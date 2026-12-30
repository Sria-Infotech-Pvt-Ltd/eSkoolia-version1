'use client';
import { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { X, Send, ExternalLink } from 'lucide-react';
import { clearWinner, exactMatch, EXTRA_PAGES, findPages, navigationTarget, type PageEntry as FlatEntry } from '@/lib/aiSearch';
import { FLAT_INDEX } from '@/lib/routes';
import { usePermissions } from '@/hooks/usePermissions';
import { useVisiblePages } from '@/hooks/useVisiblePages';
import { quickPages } from '@/lib/quick-pages';
import { getAccessToken } from '@/lib/auth';
import { API_BASE_URL } from '@/lib/api';
import { parseIntent, plannerDate } from '@/lib/aiBotIntent';
import type { BotAction, DisambiguationResult, LastViewedEntity, ResolvedIntent } from '@/types/bot';
import { createFAQProvider, createIntentResolver, createMessageDraftProvider } from '@/lib/bot/botFactory';
import { useBotContextValue } from '@/lib/bot/useBotContextValue';
import { askSchool, exampleQuestions } from '@/lib/bot/askSchool';
import { logBotQuery } from '@/lib/bot/telemetry';
import { describeBotFetchError } from '@/lib/bot/errorHandling';
import { listTodos, createTodo, toggleTodo, deleteTodo, type RemoteTodo } from '@/lib/bot/todosApi';
import { createCalendarEvent } from '@/lib/bot/calendarEventsApi';
import { toLocalISODate } from '@/lib/local-date';
import { StudentLookupResults, type StudentResult } from './aibot/StudentLookupResults';
import { StudentProfilePopup } from './aibot/StudentProfilePopup';
import { EnquiryLookupResults, type EnquiryResult } from './aibot/EnquiryLookupResults';
import { EnquiryProfilePopup } from './aibot/EnquiryProfilePopup';
import { AbsenceFlow, type AbsenceResult } from './aibot/AbsenceFlow';
import { IssueFlow, type IssueType } from './aibot/IssueFlow';
import { DisambiguationCard } from './aibot/DisambiguationCard';
import { BotText } from './aibot/BotText';
import { ConfirmationCard } from './aibot/ConfirmationCard';
import { GenericEntityResults } from './aibot/GenericEntityResults';

/** Shape returned by /api/v1/students/students/ list endpoint */
interface RawStudentAPI {
  id: number;
  first_name: string;
  last_name: string;
  admission_no?: string;
  roll_no?: string;
  current_class?: { id: number; name: string } | number | null;
  current_class_name?: string | null;
  current_section?: { id: number; name: string } | number | null;
  current_section_name?: string | null;
  status?: string;
  photo?: string;
}

function normalizeStudent(s: RawStudentAPI): StudentResult {
  const className = s.current_class_name
    ?? (typeof s.current_class === 'object' && s.current_class ? s.current_class.name : '')
    ?? '';
  const section = s.current_section_name
    ?? (typeof s.current_section === 'object' && s.current_section ? s.current_section.name : '')
    ?? '';
  return {
    id: s.id,
    fullName: `${s.first_name} ${s.last_name}`.trim(),
    admissionNo: s.admission_no,
    rollNo: s.roll_no,
    className,
    section,
    status: s.status,
    photoUrl: s.photo,
  };
}

interface Msg {
  id: string;
  role: 'user' | 'bot';
  text?: string;
  results?: FlatEntry[];
  studentResults?: StudentResult[];
  studentQuery?: string;
  genericResults?: { manifestLabel: string; manifest: import('@/types/bot').BotModuleManifest; results: import('@/types/bot').BotEntityResult[]; query?: string };
  enquiryResults?: EnquiryResult[];
  enquiryQuery?: string;
  redirect?: FlatEntry;
  collapsed?: boolean;
  collapsedCount?: number;
  isTyping?: boolean;
  phonePrompt?: string;
  quickActions?: boolean;
  examples?: boolean;
  absenceFlow?: { prefillName?: string };
  issueFlow?: { type: IssueType };
  disambiguation?: DisambiguationResult;
  disambiguationQuery?: string;
  confirmation?: { action: BotAction; params: Record<string, unknown> };
}

let _id = 0;
const uid = () => String(++_id);

/** The planner's key for the week `now` falls in; same rule as WeekAhead.tsx. */
function weekStartKey(now: Date): string {
  const day = now.getDay();
  const monday = new Date(now);
  monday.setDate(now.getDate() - (day === 0 ? 6 : day - 1));
  monday.setHours(0, 0, 0, 0);
  return toLocalISODate(monday);
}

export function AIBot() {
  const [open, setOpen] = useState(false);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [profileStudent, setProfileStudent] = useState<StudentResult | null>(null);
  const [profileEnquiry, setProfileEnquiry] = useState<EnquiryResult | null>(null);
  const [todos, setTodos] = useState<RemoteTodo[]>([]);
  const [showTodos, setShowTodos] = useState(false);
  const [showActions, setShowActions] = useState(false);
  const [showChips, setShowChips] = useState(false);
  const [todoInput, setTodoInput] = useState('');
  const router = useRouter();
  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const botContext = useBotContextValue();
  const menuPages = useVisiblePages();
  const { can } = botContext;
  const portal = usePermissions().me?.portal_type;
  const office = portal !== 'parent' && portal !== 'teacher' && portal !== 'student';
  const examples = useMemo(() => exampleQuestions(portal, can), [portal, can]);
  const myPages = useMemo(() => [...menuPages, ...EXTRA_PAGES.filter(p => !p.permission || [p.permission].flat().some(can))], [menuPages, can]);
  const resolverRef = useRef(createIntentResolver());
  const faqProviderRef = useRef(createFAQProvider());
  const draftProviderRef = useRef(createMessageDraftProvider());

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [msgs]);

  const addMsg = useCallback((m: Omit<Msg, 'id'>) => {
    setMsgs(prev => [...prev, { ...m, id: uid() }]);
  }, []);

  const handleOpen = useCallback(() => {
    setOpen(true);
    // Warm the FAQ cache and load remote to-dos in the background — first
    // query/open doesn't have to wait on either.
    void faqProviderRef.current.preload?.();
    listTodos().then(setTodos).catch(() => {});
    if (msgs.length === 0) {
      addMsg({ role: 'bot', examples: true, text: office
        ? "Hi — I'm your eskoolia assistant. Ask me about attendance, fees, students or the calendar. I can also log parent calls, find students, check enquiries by phone number, open pages and add tasks to your planner."
        : portal === 'teacher'
          ? "Hi — I'm your eskoolia assistant. Ask me about your classes, your students, homework, leave or the calendar, or type the name of a page."
          : "Hi — I'm your eskoolia assistant. Ask me about your child's attendance, fees, homework, marks or the school calendar, or type the name of a page." });
    } else {
      setMsgs(prev => {
        const resultCount = prev.filter(m => m.results || m.redirect).length;
        if (resultCount === 0) return prev;
        const collapsed = prev.map(m =>
          m.results || m.redirect ? { ...m, collapsed: true } : m
        );
        return [...collapsed, { id: uid(), role: 'bot' as const, text: '', collapsedCount: resultCount, collapsed: false }];
      });
    }
    setTimeout(() => inputRef.current?.focus(), 100);
  }, [msgs.length, addMsg, office, portal]);

  const handleClose = useCallback(() => setOpen(false), []);

  /** Renders whatever a ResolvedIntent turned out to hold — a manifest
   *  action pending confirmation, or a set of entity results. Called both
   *  from ask() and from a DisambiguationCard's onResolved. */
  const renderResolvedIntent = useCallback((intent: ResolvedIntent, fallbackQuery: string) => {
    if (intent.action) {
      addMsg({ role: 'bot', text: `Let's ${intent.action.label.toLowerCase()}:`, confirmation: { action: intent.action, params: intent.params ?? {} } });
      return;
    }
    const results = intent.entityResults ?? [];
    if (results.length === 1) {
      // All pilot manifests (students/attendance/fees) target a Student
      // entity — revisit this if a non-student-backed manifest is added.
      botContext.setLastViewedEntity({ type: 'student', id: results[0].id, label: results[0].displayLabel });
    }
    if (intent.manifest.id === 'students' || intent.manifest.id === 'attendance') {
      const students = results.map(r => normalizeStudent(r.raw as unknown as RawStudentAPI));
      addMsg({ role: 'bot', text: '', studentResults: students, studentQuery: fallbackQuery });
    } else {
      addMsg({ role: 'bot', text: '', genericResults: { manifestLabel: intent.manifest.label, manifest: intent.manifest, results, query: fallbackQuery } });
    }
  }, [addMsg, botContext]);

  const handleDisambiguation = useCallback(async (msgId: string, intent: ResolvedIntent | null, fallbackQuery: string) => {
    setMsgs(prev => prev.filter(x => x.id !== msgId));
    if (intent) renderResolvedIntent(intent, fallbackQuery);
    else addMsg({ role: 'bot', text: "I couldn't complete that — please try again." });
  }, [addMsg, renderResolvedIntent]);

  const ask = useCallback(async (typed: string) => {
    if (!typed.trim()) return;
    setInput('');
    addMsg({ role: 'user', text: typed });

    // Opening a page comes first: "navigate to student enroll" is not a student's name.
    const wanted = navigationTarget(typed);
    const q = wanted ?? typed;
    const mine = findPages(q, myPages);
    const target = exactMatch(typed, myPages) ?? (wanted ? clearWinner(mine) : null);
    if (target) {
      addMsg({ role: 'bot', redirect: target, text: `Navigating to ${target.label}…` });
      setTimeout(() => { router.push(target.path); setOpen(false); }, 680);
      return;
    }
    const others = FLAT_INDEX.filter(page => page.permission && !myPages.some(p => p.path === page.path));
    const refused = exactMatch(typed, others) ?? (wanted && !mine[0]?.full ? clearWinner(findPages(q, others)) : null);
    if (refused) {
      addMsg({ role: 'bot', text: `You don't have access to ${refused.label}. Ask your administrator if you need it.` });
      return;
    }
    if (wanted && mine[0]?.full) {
      addMsg({ role: 'bot', text: 'Which page do you mean?', results: mine.filter(m => m.full).map(m => m.page) });
      return;
    }

    const intent = parseIntent(q);
    /** Shows an answer from the school's records, with the pages this person has. True when there was one. */
    const answerFromRecords = async (question: string) => {
      setLoading(true);
      addMsg({ role: 'bot', isTyping: true, text: '' });
      const answer = await askSchool(question);
      setLoading(false);
      setMsgs(prev => prev.filter(m => !m.isTyping));
      if (!answer) return false;
      const pages = answer.pages.flatMap(path => myPages.find(p => p.path === path) ?? []);
      addMsg({ role: 'bot', text: answer.reply, results: pages.length ? pages : undefined });
      if (answer.student_id && office) botContext.setLastViewedEntity({ type: 'student', id: answer.student_id, label: 'this student' });
      return true;
    };
    /** For a request this person's role does not include: the page where they can do it, or a plain reason. */
    const notHere = (text: string, path?: string) => {
      const page = myPages.find(p => p.path === path);
      addMsg({ role: 'bot', text: page ? text : "Your role can't do that here. Ask your administrator if you need it.", results: page ? [page] : undefined });
    };

    // A question about the school's own figures ("who is absent today") before anything is recorded.
    if (!['phone-lookup', 'planner-task', 'compose-message'].includes(intent.kind) && await answerFromRecords(q)) return;

    if (intent.kind === 'report-absence' && !can('student_info.student_attendance.add')) {
      notHere(portal === 'parent' ? 'You can report the absence here. The class teacher is told at once.' : 'You can mark this in your attendance page.',
        portal === 'parent' ? '/parent/attendance' : '/teacher/attendance');
      return;
    }
    if (['report-bus', 'report-lunch', 'report-emergency'].includes(intent.kind) && !can('admin_section.complaint.add')) {
      notHere(portal === 'parent' ? "Send this to the class teacher here. If it is urgent, please also call the school." : 'You can pass this on to the office here.',
        portal === 'parent' ? '/parent/messages' : '/teacher/grievances');
      return;
    }
    if (['phone-lookup', 'enquiry-lookup'].includes(intent.kind) && !can('admin_section.admission_query.view')) {
      notHere('');
      return;
    }
    if (intent.kind === 'planner-task' && (portal === 'parent' || portal === 'student')) {
      addMsg({ role: 'bot', text: 'Use the note button at the top of the page to write yourself a reminder.' });
      return;
    }

    // Phone number lookup — check for existing enquiry
    if (intent.kind === 'phone-lookup') {
      setLoading(true);
      addMsg({ role: 'bot', isTyping: true, text: '' });
      try {
        const token = getAccessToken();
        const res = await fetch(
          `${API_BASE_URL}/api/v1/admissions/inquiries/?phone=${encodeURIComponent(intent.phone)}&limit=10`,
          { headers: token ? { Authorization: `Bearer ${token}` } : {} }
        );
        if (!res.ok) throw res;
        const data = await res.json();
        const raw: Record<string, unknown>[] = Array.isArray(data) ? data : (data.results ?? []);
        const list: EnquiryResult[] = raw.map((i) => ({
          id: i.id as number,
          student_name: (i.full_name ?? i.child_name ?? i.student_name ?? '') as string,
          parent_name: (i.parent_name ?? i.guardian_name ?? '') as string,
          phone: (i.phone ?? '') as string,
          email: (i.email ?? '') as string,
          address: (i.address ?? '') as string,
          description: (i.description ?? '') as string,
          class_applied: (i.school_class_name ?? i.class_applied ?? '') as string,
          status: (i.active_status ?? i.status ?? 'new') as string,
          query_date: (i.query_date ?? null) as string | null,
          follow_up_date: (i.follow_up_date ?? null) as string | null,
          next_follow_up_date: (i.next_follow_up_date ?? null) as string | null,
          assigned: (i.assigned ?? '') as string,
          source_name: (i.source_name ?? '') as string,
          lead_score: (i.lead_score ?? 0) as number,
          documents_status: (i.documents_status ?? '') as string,
          note: (i.note ?? '') as string,
          no_of_child: (i.no_of_child ?? 1) as number,
          family_id: i.family_id as number | undefined,
          sibling_ids: i.sibling_ids as number[] | undefined,
        }));
        setMsgs(prev => {
          const withoutTyping = prev.filter(m => !m.isTyping);
          if (list.length > 0) {
            return [...withoutTyping, {
              id: uid(), role: 'bot' as const, text: '',
              enquiryResults: list, enquiryQuery: intent.phone,
            }];
          }
          return [...withoutTyping, {
            id: uid(), role: 'bot' as const, text: '',
            phonePrompt: intent.phone,
          }];
        });
      } catch (e) {
        const text = await describeBotFetchError(e, 'enquiries');
        setMsgs(prev => [...prev.filter(m => !m.isTyping), { id: uid(), role: 'bot' as const, text }]);
      } finally {
        setLoading(false);
      }
      return;
    }

    // Report Absence (fallback path — the attendance manifest's
    // mark-absent action handles the case where a student name is already
    // in the query; this launches the richer multi-step flow when it isn't)
    if (intent.kind === 'report-absence') {
      addMsg({ role: 'bot', text: 'Let me help you log this absence.', absenceFlow: { prefillName: intent.query || undefined } });
      return;
    }

    if (intent.kind === 'report-bus') {
      addMsg({ role: 'bot', text: "I'll log this bus issue.", issueFlow: { type: 'bus' } });
      return;
    }

    if (intent.kind === 'report-lunch') {
      addMsg({ role: 'bot', text: "I'll log this lunch concern.", issueFlow: { type: 'lunch' } });
      return;
    }

    if (intent.kind === 'report-emergency') {
      addMsg({ role: 'bot', text: "I'll log this emergency pickup request.", issueFlow: { type: 'emergency' } });
      return;
    }

    // Enquiry lookup (admissions — not a converted manifest yet)
    if (intent.kind === 'enquiry-lookup') {
      setLoading(true);
      try {
        const token = getAccessToken();
        const res = await fetch(
          `${API_BASE_URL}/api/v1/admissions/inquiries/?search=${encodeURIComponent(intent.query)}&limit=5`,
          { headers: token ? { Authorization: `Bearer ${token}` } : {} }
        );
        if (!res.ok) throw res;
        const data = await res.json();
        const list: EnquiryResult[] = (Array.isArray(data) ? data : (data.results ?? [])).map((i: Record<string, unknown>) => ({
          id: i.id as number,
          student_name: (i.full_name ?? i.child_name ?? i.student_name ?? '') as string,
          parent_name: (i.parent_name ?? i.guardian_name ?? '') as string,
          phone: (i.phone ?? i.contact_number ?? '') as string,
          email: (i.email ?? '') as string,
          address: (i.address ?? '') as string,
          description: (i.description ?? '') as string,
          class_applied: (i.school_class_name ?? i.class_applied ?? i.grade ?? '') as string,
          status: (i.active_status ?? i.status ?? 'new') as string,
          query_date: (i.query_date ?? null) as string | null,
          follow_up_date: (i.follow_up_date ?? null) as string | null,
          next_follow_up_date: (i.next_follow_up_date ?? null) as string | null,
          assigned: (i.assigned ?? '') as string,
          source_name: (i.source_name ?? '') as string,
          lead_score: (i.lead_score ?? 0) as number,
          documents_status: (i.documents_status ?? '') as string,
          note: (i.note ?? '') as string,
          no_of_child: (i.no_of_child ?? 1) as number,
          family_id: i.family_id as number | undefined,
          sibling_ids: i.sibling_ids as number[] | undefined,
        }));
        setMsgs(prev => {
          const withoutTyping = prev.filter(m => !m.isTyping);
          return [...withoutTyping, { id: uid(), role: 'bot' as const, text: '', enquiryResults: list, enquiryQuery: intent.query }];
        });
      } catch (e) {
        const text = await describeBotFetchError(e, 'enquiries');
        setMsgs(prev => [...prev.filter(m => !m.isTyping), { id: uid(), role: 'bot' as const, text }]);
      } finally {
        setLoading(false);
      }
      return;
    }

    // Planner task
    if (intent.kind === 'planner-task') {
      const when = plannerDate(intent.day, intent.time);
      if (!when) {
        addMsg({ role: 'bot', text: `I didn't understand the time "${intent.time}". Try "add wednesday 10am staff meeting".` });
        return;
      }
      const wk = weekStartKey(when.date);
      const created = await createCalendarEvent(wk, {
        dayIndex: (when.date.getDay() + 6) % 7, time: when.time, title: intent.title.slice(0, 255), category: 'meeting', aiGenerated: true,
      }).catch(() => null);
      if (created) {
        window.dispatchEvent(new CustomEvent('eskoolia-planner-updated', { detail: { weekKey: wk } }));
        addMsg({ role: 'bot', text: `✅ Added to your planner: **${intent.title}** on **${when.date.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'short' })}** at **${when.time}**. To change or move it, open the planner on your home screen and click it.` });
      } else {
        addMsg({ role: 'bot', text: await describeBotFetchError(null, 'your planner') });
      }
      return;
    }

    // Compose message — TemplateDraftProvider today, LLMDraftProvider stub later
    if (intent.kind === 'compose-message') {
      const template = await draftProviderRef.current.draft(intent.topic);
      addMsg({ role: 'bot', text: `📝 Here's a draft message about **${intent.topic}**:\n\n---\n\n${template}\n\n---\n\n_Copy and customize as needed._` });
      return;
    }

    // Everything else: try the manifest-driven resolver first (students,
    // attendance, fees today), then the FAQ provider, then page search.
    setLoading(true);
    addMsg({ role: 'bot', isTyping: true, text: '' });

    let resolved: Awaited<ReturnType<typeof resolverRef.current.resolve>>;
    try {
      resolved = can('student_info.student_list.view') ? await resolverRef.current.resolve(q, botContext) : null;
    } catch (e) {
      const text = await describeBotFetchError(e, 'student records');
      setLoading(false);
      setMsgs(prev => [...prev.filter(m => !m.isTyping), { id: uid(), role: 'bot' as const, text }]);
      return;
    }
    const resolvedLabel = !resolved ? 'unrecognized' : resolved.kind === 'disambiguation' ? 'disambiguation' : (resolved.action?.id ?? resolved.manifest.id);
    logBotQuery(q, resolverRef.current.resolverType, resolvedLabel);

    if (resolved?.kind === 'disambiguation') {
      const choice = resolved;
      setLoading(false);
      setMsgs(prev => {
        const withoutTyping = prev.filter(m => !m.isTyping);
        return [...withoutTyping, { id: uid(), role: 'bot' as const, text: '', disambiguation: choice, disambiguationQuery: q }];
      });
      return;
    }

    // Read as a name, but nobody has that name and it is a page: show the page.
    const noSuchName = resolved?.kind === 'resolved' && !resolved.action && !resolved.entityResults?.length;
    if (noSuchName && mine[0]?.full) resolved = null;

    if (resolved?.kind === 'resolved') {
      setLoading(false);
      setMsgs(prev => prev.filter(m => !m.isTyping));
      renderResolvedIntent(resolved, q);
      return;
    }

    // FAQ provider — unified topic classification + lookup (fixes the
    // previous PARENT_FAQ/QA_TOPICS disconnect: same topic_key drives both).
    const topicKey = noSuchName ? null : faqProviderRef.current.classify(q);
    if (topicKey) {
      const answer = await faqProviderRef.current.lookup(topicKey);
      if (answer) {
        setLoading(false);
        setMsgs(prev => prev.filter(m => !m.isTyping));
        addMsg({ role: 'bot', text: answer });
        return;
      }
    }

    const pages: FlatEntry[] = mine.slice(0, 5).map(m => m.page);

    // Teachers type a student's name too: the report of a student in their own classes.
    if (!pages.length && portal === 'teacher' && /^[a-z .'-]{3,60}$/i.test(q)) {
      setMsgs(prev => prev.filter(m => !m.isTyping));
      if (await answerFromRecords(`report of ${q}`)) return;
    }

    setLoading(false);
    setMsgs(prev => {
      const withoutTyping = prev.filter(m => !m.isTyping);
      const botReply: Msg = {
        id: uid(),
        role: 'bot',
        text: pages.length > 0
          ? `Found ${pages.length} result${pages.length > 1 ? 's' : ''} for "${q}":`
          : `I don't have an answer for "${q}" yet. Try one of these:`,
        examples: !pages.length,
        results: pages.length > 0 ? pages : undefined,
      };
      return [...withoutTyping, botReply];
    });
  }, [addMsg, router, botContext, renderResolvedIntent, myPages, can, office, portal]);

  return (
    <>
      {/* Launcher */}
      <button
        onClick={handleOpen}
        className="ai-launcher"
        aria-label="Open AI assistant"
        style={{
          // --page-footer-height is set by pages that have their own fixed footer.
          position: 'fixed', right: 22, bottom: 'calc(22px + var(--page-footer-height, 0px))', zIndex: 450,
          width: 58, height: 58, borderRadius: '50%', cursor: 'pointer',
          border: 'none', padding: 0,
          background: 'radial-gradient(circle at 30% 28%, #3a2a82 0%, #150d3a 60%, #0a0820 100%)',
          boxShadow: '0 14px 32px -10px rgba(88,54,224,0.55), 0 2px 4px rgba(14,16,32,0.1), inset 0 1px 0 rgba(255,255,255,0.12), inset 0 -8px 18px rgba(124,91,255,0.18)',
          transition: 'transform 0.22s, box-shadow 0.22s',
          overflow: 'hidden',
        }}
        onMouseEnter={e => { (e.currentTarget as HTMLButtonElement).style.transform = 'translateY(-2px) scale(1.05)'; }}
        onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.transform = 'none'; }}
      >
        {/* Halo */}
        <span style={{
          position: 'absolute', inset: -2, borderRadius: '50%', pointerEvents: 'none',
          background: 'conic-gradient(from 0deg, transparent 0%, #7c5bff 25%, #a78bfa 40%, transparent 60%, #5836e0 80%, transparent 100%)',
          animation: 'aiSpin 4s linear infinite', opacity: 0.85, filter: 'blur(0.5px)',
        }} />
        {/* Inner mask */}
        <span style={{
          position: 'absolute', inset: 1, borderRadius: '50%',
          background: 'radial-gradient(circle at 30% 28%, #3a2a82 0%, #150d3a 60%, #0a0820 100%)',
        }} />
        {/* Sparkle */}
        <svg style={{ position: 'relative', zIndex: 10, width: 30, height: 30, display: 'block', margin: 'auto' }} viewBox="0 0 32 32">
          <defs>
            <linearGradient id="aig1" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#fff"/>
              <stop offset="50%" stopColor="#e9defb"/>
              <stop offset="100%" stopColor="#a78bfa"/>
            </linearGradient>
          </defs>
          <g style={{ animation: 'aiPulse 2.4s ease-in-out infinite', transformOrigin: 'center' }}>
            <path d="M16 3 L18.4 12.2 L27.6 14.6 L18.4 17 L16 26.2 L13.6 17 L4.4 14.6 L13.6 12.2 Z" fill="url(#aig1)" style={{ filter: 'drop-shadow(0 0 6px rgba(167,139,250,0.6))' }}/>
          </g>
          <circle cx="25" cy="7" r="1.6" fill="#fff" opacity="0.9"/>
          <circle cx="6" cy="24" r="1.1" fill="#fff" opacity="0.7"/>
        </svg>
        {/* Orbiting particle */}
        <span style={{ position: 'absolute', inset: -2, borderRadius: '50%', animation: 'aiSpin 5.5s linear infinite reverse' }}>
          <span style={{
            position: 'absolute', top: 2, left: '50%', transform: 'translateX(-50%)',
            width: 6, height: 6, borderRadius: '50%', background: 'white',
            boxShadow: '0 0 8px rgba(255,255,255,0.95), 0 0 14px rgba(167,139,250,0.7)',
          }}/>
        </span>
      </button>

      {/* Panel */}
      {open && (
        <div
          style={{
            position: 'fixed', right: 22, bottom: 'calc(92px + var(--page-footer-height, 0px))', zIndex: 460,
            width: 'min(380px, calc(100vw - 24px))', maxHeight: 'min(540px, calc(100vh - 104px - var(--page-footer-height, 0px)))', borderRadius: 22,
            background: 'var(--bg-1)', border: '1px solid var(--bd)',
            boxShadow: '0 20px 60px -10px rgba(14,16,32,0.25)',
            display: 'flex', flexDirection: 'column', overflow: 'hidden',
            animation: 'aiBotOpen 0.22s cubic-bezier(0.34,1.56,0.64,1) both',
          }}
        >
          {/* Header */}
          <div style={{
            padding: '14px 16px 12px', borderBottom: '1px solid var(--bd)',
            display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0
          }}>
            <div style={{
              width: 36, height: 36, borderRadius: 10, flexShrink: 0,
              background: 'radial-gradient(circle at 30% 28%, #3a2a82 0%, #150d3a 60%, #0a0820 100%)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
            }}>
              <svg width="18" height="18" viewBox="0 0 32 32">
                <defs>
                  <linearGradient id="aig2" x1="0%" y1="0%" x2="100%" y2="100%">
                    <stop offset="0%" stopColor="#fff"/>
                    <stop offset="100%" stopColor="#a78bfa"/>
                  </linearGradient>
                </defs>
                <path d="M16 3 L18.4 12.2 L27.6 14.6 L18.4 17 L16 26.2 L13.6 17 L4.4 14.6 L13.6 12.2 Z" fill="url(#aig2)"/>
              </svg>
            </div>
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--ink-1)' }}>Ask eskoolia</div>
              <div style={{ fontSize: 11, color: 'var(--ink-3)', display: 'flex', alignItems: 'center', gap: 4 }}>
                <span style={{ width: 6, height: 6, borderRadius: '50%', background: '#22c55e', display: 'inline-block' }}/>
                Online · ask a question or open a page
              </div>
            </div>
            <button onClick={handleClose} style={{
              width: 28, height: 28, borderRadius: 8, border: '1px solid var(--bd)',
              background: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
            }}>
              <X size={14} color="var(--ink-3)" />
            </button>
          </div>

          {/* Todo Widget — apps/user/todos/, shared with the dashboard's Smart To-Do widget */}
          <div style={{ borderBottom: '1px solid var(--bd)', flexShrink: 0 }}>
            <button
              onClick={() => setShowTodos(t => !t)}
              style={{
                width: '100%', padding: '8px 16px', display: 'flex', alignItems: 'center', gap: 8,
                background: 'none', border: 'none', cursor: 'pointer', textAlign: 'left',
              }}
            >
              <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--ink-3)', textTransform: 'uppercase', letterSpacing: '0.06em', flex: 1 }}>
                ✓ To-Do ({todos.filter(t => !t.completed).length} pending)
              </span>
              <span style={{ fontSize: 11, color: 'var(--pu)' }}>{showTodos ? '▲' : '▼'}</span>
            </button>
            {showTodos && (
              <div style={{ padding: '0 16px 10px' }}>
                {todos.length === 0 && (
                  <div style={{ fontSize: 12, color: 'var(--ink-3)', textAlign: 'center', padding: '8px 0' }}>No tasks yet</div>
                )}
                {todos.map(t => (
                  <div key={t.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '4px 0', borderBottom: '1px solid var(--bd)' }}>
                    <input
                      type="checkbox" checked={t.completed}
                      onChange={() => {
                        setTodos(prev => prev.map(x => x.id === t.id ? { ...x, completed: !x.completed } : x));
                        toggleTodo(t.id, !t.completed).catch(() => {});
                      }}
                      style={{ cursor: 'pointer', accentColor: 'var(--pu)' }}
                    />
                    <span style={{ flex: 1, fontSize: 12, color: t.completed ? 'var(--ink-3)' : 'var(--ink-1)', textDecoration: t.completed ? 'line-through' : 'none' }}>{t.text}</span>
                    <button
                      onClick={() => {
                        setTodos(prev => prev.filter(x => x.id !== t.id));
                        deleteTodo(t.id).catch(() => {});
                      }}
                      style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--ink-3)', fontSize: 14, lineHeight: 1 }}
                    >×</button>
                  </div>
                ))}
                <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
                  <input
                    value={todoInput} onChange={e => setTodoInput(e.target.value)}
                    onKeyDown={e => {
                      if (e.key === 'Enter' && todoInput.trim()) {
                        const text = todoInput.trim();
                        setTodoInput('');
                        createTodo(text).then(created => { if (created) setTodos(prev => [...prev, created]); });
                      }
                    }}
                    placeholder="Add task…" style={{
                      flex: 1, fontSize: 12, padding: '5px 10px',
                      border: '1px solid var(--bd)', borderRadius: 8, background: 'var(--bg-2)', outline: 'none',
                    }}
                  />
                  <button
                    onClick={() => {
                      if (todoInput.trim()) {
                        const text = todoInput.trim();
                        setTodoInput('');
                        createTodo(text).then(created => { if (created) setTodos(prev => [...prev, created]); });
                      }
                    }}
                    style={{
                      padding: '5px 10px', background: 'var(--pu)', color: '#fff',
                      border: 'none', borderRadius: 8, cursor: 'pointer', fontSize: 12,
                    }}
                  >+</button>
                </div>
              </div>
            )}
          </div>

          {/* Messages */}
          <div style={{ flex: 1, overflowY: 'auto', padding: '12px 16px', display: 'flex', flexDirection: 'column', gap: 10 }}>
            {msgs.map(m => {
              if (m.collapsedCount) {
                return (
                  <div key={m.id} style={{ textAlign: 'center' }}>
                    <button
                      onClick={() => setMsgs(prev => prev.map(x => ({ ...x, collapsed: false })).filter(x => !x.collapsedCount))}
                      style={{
                        fontSize: 11, color: 'var(--pu)', background: 'none', border: '1px solid var(--bd)',
                        borderRadius: 20, padding: '3px 12px', cursor: 'pointer',
                      }}
                    >
                      {m.collapsedCount} previous result{m.collapsedCount > 1 ? 's' : ''} — show
                    </button>
                  </div>
                );
              }
              if (m.collapsed) return null;
              return (
                <div key={m.id} style={{ display: 'flex', flexDirection: 'column', gap: 6, alignItems: m.role === 'user' ? 'flex-end' : 'flex-start' }}>
                  {m.isTyping ? (
                    <div style={{
                      padding: '8px 12px', background: 'var(--bg-2)', borderRadius: 12,
                      fontSize: 13, color: 'var(--ink-3)',
                    }}>…</div>
                  ) : (
                    <>
                      {m.text && (
                        <div style={{
                          padding: '8px 12px', maxWidth: '80%',
                          background: m.role === 'user' ? 'var(--pu)' : 'var(--bg-2)',
                          color: m.role === 'user' ? '#fff' : 'var(--ink-1)',
                          borderRadius: m.role === 'user' ? '12px 12px 4px 12px' : '12px 12px 12px 4px',
                          fontSize: 13, lineHeight: '1.5',
                        }}>
                          {m.role === 'bot' ? <BotText text={m.text} /> : m.text}
                        </div>
                      )}
                      {m.examples && (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, maxWidth: '92%' }}>
                          {examples.map(question => (
                            <button key={question} type="button" disabled={loading} onClick={() => ask(question)} style={{
                              fontSize: 11, padding: '4px 10px', border: '1px solid var(--bd)', borderRadius: 20,
                              background: 'var(--pu-soft)', color: 'var(--pu)', fontWeight: 600, cursor: 'pointer',
                            }}>{question}</button>
                          ))}
                        </div>
                      )}
                      {m.redirect && (
                        <div style={{
                          width: '100%', padding: '10px 12px',
                          background: 'linear-gradient(135deg, rgba(124,91,255,0.08), rgba(88,54,224,0.04))',
                          border: '1px solid rgba(124,91,255,0.2)', borderRadius: 12,
                          display: 'flex', alignItems: 'center', gap: 8,
                        }}>
                          <div style={{
                            width: 28, height: 28, borderRadius: 8,
                            background: m.redirect.bg, flexShrink: 0,
                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                          }}>
                            {m.redirect.icon && <m.redirect.icon size={14} color={m.redirect.ic} strokeWidth={1.5}/>}
                          </div>
                          <div style={{ flex: 1 }}>
                            <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink-1)' }}>{m.redirect.label}</div>
                            <div style={{ fontSize: 11, color: 'var(--ink-3)' }}>{m.redirect.path}</div>
                          </div>
                          <ExternalLink size={13} color="var(--pu)" />
                        </div>
                      )}
                      {m.results && !m.collapsed && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, width: '100%' }}>
                          {m.results.slice(0, 5).map(r => (
                            <Link key={r.path} href={r.path} onClick={handleClose} style={{ textDecoration: 'none' }}>
                              <div
                                style={{
                                  padding: '8px 10px', background: 'var(--bg-1)',
                                  border: '1px solid var(--bd)', borderRadius: 10,
                                  display: 'flex', alignItems: 'center', gap: 8,
                                  transition: 'border-color 0.15s',
                                }}
                                onMouseEnter={e => (e.currentTarget.style.borderColor = 'rgba(124,91,255,0.3)')}
                                onMouseLeave={e => (e.currentTarget.style.borderColor = 'var(--bd)')}
                              >
                                <div style={{
                                  width: 24, height: 24, borderRadius: 6,
                                  background: r.bg, flexShrink: 0,
                                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                                }}>
                                  {r.icon && <r.icon size={12} color={r.ic} strokeWidth={1.5}/>}
                                </div>
                                <div style={{ flex: 1, minWidth: 0 }}>
                                  <div style={{ fontSize: 12.5, fontWeight: 500, color: 'var(--ink-1)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.label}</div>
                                  <div style={{ fontSize: 10.5, color: 'var(--ink-3)' }}>{r.path}</div>
                                </div>
                              </div>
                            </Link>
                          ))}
                        </div>
                      )}
                      {m.studentResults && (
                        <div style={{ width: '100%' }}>
                          <StudentLookupResults
                            students={m.studentResults}
                            query={m.studentQuery || ''}
                            onViewProfile={(student) => {
                              setProfileStudent(student);
                              botContext.setLastViewedEntity({ type: 'student', id: student.id, label: student.fullName || 'this student' } as LastViewedEntity);
                            }}
                          />
                        </div>
                      )}
                      {m.genericResults && (
                        <div style={{ width: '100%' }}>
                          <GenericEntityResults manifest={m.genericResults.manifest} results={m.genericResults.results} query={m.genericResults.query} />
                        </div>
                      )}
                      {m.disambiguation && (
                        <div style={{ width: '100%' }}>
                          <DisambiguationCard
                            result={m.disambiguation}
                            onResolved={(resolvedIntent) => handleDisambiguation(m.id, resolvedIntent, m.disambiguationQuery || '')}
                          />
                        </div>
                      )}
                      {m.confirmation && (
                        <div style={{ width: '100%' }}>
                          <ConfirmationCard
                            action={m.confirmation.action}
                            params={m.confirmation.params}
                            context={botContext}
                            onDone={(result) => {
                              setMsgs(prev => prev.filter(x => x.id !== m.id));
                              addMsg({ role: 'bot', text: result.success ? `✅ ${result.message}` : `⚠️ ${result.message}` });
                            }}
                            onCancel={() => setMsgs(prev => prev.filter(x => x.id !== m.id))}
                          />
                        </div>
                      )}
                      {m.enquiryResults && (
                        <div style={{ width: '100%' }}>
                          <EnquiryLookupResults
                            enquiries={m.enquiryResults}
                            query={m.enquiryQuery || ''}
                            onViewReport={(e) => setProfileEnquiry(e)}
                          />
                        </div>
                      )}
                      {m.phonePrompt && (
                        <div style={{
                          width: '100%', padding: '12px', border: '1px solid var(--bd)',
                          borderRadius: 10, background: 'var(--bg-0)',
                        }}>
                          <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink-1)', marginBottom: 4 }}>
                            📵 No enquiry found
                          </div>
                          <div style={{ fontSize: 11.5, color: 'var(--ink-2)', marginBottom: 10 }}>
                            No existing enquiry for <strong>{m.phonePrompt}</strong>. Would you like to create a new enquiry for this number?
                          </div>
                          <div style={{ display: 'flex', gap: 8 }}>
                            <button
                              onClick={() => {
                                router.push(`/admissions/command-center?prefill_phone=${encodeURIComponent(m.phonePrompt!)}`);
                                setOpen(false);
                              }}
                              style={{
                                fontSize: 11.5, fontWeight: 600, color: '#fff',
                                background: 'var(--pu)', border: 'none', borderRadius: 8,
                                padding: '6px 14px', cursor: 'pointer',
                              }}
                            >
                              ✚ Create New Enquiry
                            </button>
                            <button
                              onClick={() => router.push('/admissions/command-center')}
                              style={{
                                fontSize: 11.5, fontWeight: 600, color: 'var(--pu)',
                                background: 'var(--pu-soft)', border: 'none', borderRadius: 8,
                                padding: '6px 14px', cursor: 'pointer',
                              }}
                            >
                              Open Admissions
                            </button>
                          </div>
                        </div>
                      )}
                      {m.quickActions && (
                        <div style={{ width: '100%', marginTop: 6 }}>
                          <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--ink-3)', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 6 }}>
                            📞 Log a Parent Call
                          </div>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                            {([
                              { icon: '🏥', label: 'Absence', color: '#dc2626', bg: 'rgba(220,38,38,0.07)', border: 'rgba(220,38,38,0.3)', action: 'absence' },
                              { icon: '🚌', label: 'Bus Issue', color: '#d97706', bg: 'rgba(217,119,6,0.07)', border: 'rgba(217,119,6,0.3)', action: 'bus' },
                              { icon: '🍱', label: 'Lunch', color: '#16a34a', bg: 'rgba(22,163,74,0.07)', border: 'rgba(22,163,74,0.3)', action: 'lunch' },
                              { icon: '🚨', label: 'Pickup', color: '#7c3aed', bg: 'rgba(124,58,237,0.07)', border: 'rgba(124,58,237,0.3)', action: 'emergency' },
                            ] as const).map(c => (
                              <button
                                key={c.action}
                                onClick={() => {
                                  if (c.action === 'absence') {
                                    addMsg({ role: 'bot', text: 'Let me help you log this absence.', absenceFlow: {} });
                                  } else {
                                    const labels = { bus: 'bus issue', lunch: 'lunch concern', emergency: 'emergency pickup' } as const;
                                    addMsg({ role: 'bot', text: `I'll log this ${labels[c.action]}.`, issueFlow: { type: c.action } });
                                  }
                                }}
                                style={{
                                  fontSize: 10.5, padding: '4px 10px', border: `1px solid ${c.border}`,
                                  borderRadius: 20, background: c.bg, cursor: 'pointer',
                                  color: c.color, fontWeight: 600, transition: 'all 0.12s',
                                }}
                                onMouseEnter={e => { (e.currentTarget as HTMLButtonElement).style.background = c.bg.replace('0.07', '0.18'); }}
                                onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.background = c.bg; }}
                              >{c.icon} {c.label}</button>
                            ))}
                          </div>
                        </div>
                      )}
                      {m.absenceFlow && (
                        <div style={{ width: '100%' }}>
                          <AbsenceFlow
                            prefillName={m.absenceFlow.prefillName}
                            onComplete={(result: AbsenceResult) => {
                              setMsgs(prev => prev.filter(x => x.id !== m.id));
                              const dateLabel = new Date(result.date + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
                              const classLabel = [result.className, result.sectionName].filter(Boolean).join('-');
                              addMsg({ role: 'bot', text: `✅ **${result.studentName}** (${classLabel}) marked absent for ${dateLabel}.\n_Reason: ${result.notes}_\n\nAttendance has been updated in the system.` });
                            }}
                            onCancel={() => {
                              setMsgs(prev => prev.filter(x => x.id !== m.id));
                            }}
                          />
                        </div>
                      )}
                      {m.issueFlow && (
                        <div style={{ width: '100%' }}>
                          <IssueFlow
                            type={m.issueFlow.type}
                            onComplete={(note: string) => {
                              setMsgs(prev => prev.filter(x => x.id !== m.id));
                              const labels: Record<IssueType, string> = { bus: '🚌 Bus issue', lunch: '🍱 Lunch concern', emergency: '🚨 Emergency pickup' };
                              addMsg({ role: 'bot', text: `✅ ${labels[m.issueFlow!.type]} saved in the complaint register:\n_"${note}"_\n\nPlease follow up with the relevant staff.` });
                            }}
                            onCancel={() => {
                              setMsgs(prev => prev.filter(x => x.id !== m.id));
                            }}
                          />
                        </div>
                      )}
                    </>
                  )}
                </div>
              );
            })}
            <div ref={bottomRef} />
          </div>

          {/* Input */}
          <div style={{
            padding: '10px 12px', borderTop: '1px solid var(--bd)',
            display: 'flex', flexDirection: 'column', gap: 6, flexShrink: 0,
          }}>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <input
              ref={inputRef}
              value={input}
              onChange={e => setInput(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ask(input); } }}
              placeholder={portal === 'parent' ? 'Ask about your child, or type a page…' : 'Ask a question, or type a page or name…'}
              disabled={loading}
              style={{
                flex: 1, height: 36, borderRadius: 10, border: '1px solid var(--bd)',
                background: 'var(--bg-2)', padding: '0 12px', fontSize: 13,
                color: 'var(--ink-1)', outline: 'none',
              }}
            />
            <button
              onClick={() => ask(input)}
              disabled={loading || !input.trim()}
              style={{
                width: 36, height: 36, borderRadius: 10, flexShrink: 0,
                background: 'var(--pu)', border: 'none', cursor: 'pointer',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                opacity: (!input.trim() || loading) ? 0.5 : 1,
              }}
            >
              <Send size={14} color="#fff" />
            </button>
            </div>
            <p style={{ fontSize: 10, color: 'var(--ink-3)', margin: '0', padding: '0 4px', textAlign: 'center' }}>
              {office ? 'Ask a question, or type a student name, phone number or page name' : 'Answers come from the school’s own records'}
            </p>
            {/* Collapsible quick-actions */}
            <button
              onClick={() => setShowChips(s => !s)}
              style={{
                width: '100%', background: 'var(--bg-2)', border: '1px solid var(--bd)',
                borderRadius: 8, padding: '5px 10px', cursor: 'pointer',
                display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                fontSize: 11, color: 'var(--ink-2)', fontWeight: 500,
              }}
            >
              <span>⚡ Quick actions</span>
              <span style={{ fontSize: 10, color: 'var(--ink-3)' }}>{showChips ? '▲ hide' : '▼ show'}</span>
            </button>
            {showChips && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {/* ── Group 1: Call-log actions ── */}
                {(can('student_info.student_attendance.add') || can('admin_section.complaint.add')) && <div>
                  <div style={{ fontSize: 9.5, fontWeight: 700, color: 'var(--ink-3)', textTransform: 'uppercase', letterSpacing: '0.07em', marginBottom: 4 }}>
                    📞 Log a Call
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                    {([
                      { label: '🏥 Absence', q: 'report absence', need: 'student_info.student_attendance.add', color: '#dc2626', bg: 'rgba(220,38,38,0.07)', border: 'rgba(220,38,38,0.3)' },
                      { label: '🚌 Bus Issue', q: 'bus late', need: 'admin_section.complaint.add', color: '#d97706', bg: 'rgba(217,119,6,0.07)', border: 'rgba(217,119,6,0.3)' },
                      { label: '🍱 Lunch', q: 'forgot lunch', need: 'admin_section.complaint.add', color: '#16a34a', bg: 'rgba(22,163,74,0.07)', border: 'rgba(22,163,74,0.3)' },
                      { label: '🚨 Pickup', q: 'emergency pickup', need: 'admin_section.complaint.add', color: '#7c3aed', bg: 'rgba(124,58,237,0.07)', border: 'rgba(124,58,237,0.3)' },
                    ] as const).filter(c => can(c.need)).map(c => (
                      <button key={c.q} onClick={() => { ask(c.q); setShowChips(false); }} style={{
                        fontSize: 10.5, padding: '4px 10px', border: `1px solid ${c.border}`,
                        borderRadius: 20, background: c.bg, cursor: 'pointer',
                        color: c.color, fontWeight: 600, transition: 'all 0.12s',
                      }}
                      onMouseEnter={e => { (e.currentTarget as HTMLButtonElement).style.background = c.bg.replace('0.07', '0.18'); }}
                      onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.background = c.bg; }}
                      >{c.label}</button>
                    ))}
                  </div>
                </div>}
                {/* ── Group 2: Navigate ── */}
                <div>
                  <div style={{ fontSize: 9.5, fontWeight: 700, color: 'var(--ink-3)', textTransform: 'uppercase', letterSpacing: '0.07em', marginBottom: 4 }}>
                    🔗 Go To
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                    {quickPages(myPages, 7).map(c => (
                      <button key={c.path} onClick={() => { router.push(c.path); setShowChips(false); }} style={{
                        fontSize: 10.5, padding: '3px 9px', border: '1px solid var(--bd)',
                        borderRadius: 20, background: 'var(--bg-2)', cursor: 'pointer',
                        color: 'var(--ink-2)', transition: 'all 0.12s',
                      }}
                      onMouseEnter={e => { (e.currentTarget as HTMLButtonElement).style.background = 'var(--pu-soft)'; (e.currentTarget as HTMLButtonElement).style.color = 'var(--pu)'; }}
                      onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.background = 'var(--bg-2)'; (e.currentTarget as HTMLButtonElement).style.color = 'var(--ink-2)'; }}
                      >{c.label}</button>
                    ))}
                  </div>
                </div>
                {/* ── Group 3: Search & Tools ── */}
                {portal !== 'parent' && portal !== 'student' && <div>
                  <div style={{ fontSize: 9.5, fontWeight: 700, color: 'var(--ink-3)', textTransform: 'uppercase', letterSpacing: '0.07em', marginBottom: 4 }}>
                    🔍 Search & Tools
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                    {can('student_info.student_list.view') && <button onClick={() => { setInput('find '); setShowChips(false); setTimeout(() => inputRef.current?.focus(), 50); }} style={{ fontSize: 10.5, padding: '3px 9px', border: '1px solid rgba(109,74,255,0.4)', borderRadius: 20, background: 'var(--pu-soft)', cursor: 'pointer', color: 'var(--pu)', fontWeight: 600, transition: 'all 0.12s' }} onMouseEnter={e => { (e.currentTarget as HTMLButtonElement).style.background = 'var(--pu)'; (e.currentTarget as HTMLButtonElement).style.color = '#fff'; }} onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.background = 'var(--pu-soft)'; (e.currentTarget as HTMLButtonElement).style.color = 'var(--pu)'; }}>🎓 Find student…</button>}
                    {can('admin_section.admission_query.view') && <button onClick={() => { setInput('find enquiry '); setShowChips(false); setTimeout(() => inputRef.current?.focus(), 50); }} style={{ fontSize: 10.5, padding: '3px 9px', border: '1px solid rgba(234,88,12,0.4)', borderRadius: 20, background: '#FEF3C7', cursor: 'pointer', color: '#92400E', fontWeight: 600, transition: 'all 0.12s' }} onMouseEnter={e => { (e.currentTarget as HTMLButtonElement).style.background = '#EA580C'; (e.currentTarget as HTMLButtonElement).style.color = '#fff'; }} onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.background = '#FEF3C7'; (e.currentTarget as HTMLButtonElement).style.color = '#92400E'; }}>📋 Find enquiry…</button>}
                    <button onClick={() => { setInput('add wednesday 10am '); setShowChips(false); setTimeout(() => inputRef.current?.focus(), 50); }} style={{ fontSize: 10.5, padding: '3px 9px', border: '1px solid rgba(59,130,246,0.4)', borderRadius: 20, background: '#DBEAFE', cursor: 'pointer', color: '#1E40AF', fontWeight: 600, transition: 'all 0.12s' }} onMouseEnter={e => { (e.currentTarget as HTMLButtonElement).style.background = '#3B82F6'; (e.currentTarget as HTMLButtonElement).style.color = '#fff'; }} onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.background = '#DBEAFE'; (e.currentTarget as HTMLButtonElement).style.color = '#1E40AF'; }}>📅 Add to planner…</button>
                  </div>
                </div>}
              </div>
            )}
          </div>
        </div>
      )}
      {profileStudent && (
        <StudentProfilePopup student={profileStudent} onClose={() => setProfileStudent(null)} />
      )}
      {profileEnquiry && (
        <EnquiryProfilePopup enquiry={profileEnquiry} onClose={() => setProfileEnquiry(null)} />
      )}
    </>
  );
}
