"use client";

import { toLocalISODate } from "@/lib/local-date";
import { FormEvent, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ToastContainer, toast } from "react-toastify";
import { X, Download, RefreshCw, Plus, Search, Send, Phone, MessageSquare, FileCheck, Copy, CheckCircle2, Sparkles, BarChart2, GraduationCap } from "lucide-react";
import { AnimatePresence } from "framer-motion";
import { apiRequestWithRefresh } from "@/lib/api-auth";
import { fetchAllRows } from "@/lib/csv";
import { CONVERT_PERMISSION, convertPath, errorText, fieldErrors, gradeLabel, joinDescription, logContact, saveEnquiry, splitDescription } from "@/lib/admissionEnquiry";
import { usePermissions } from "@/hooks/usePermissions";
import { ErpTitle } from "@/components/common/ErpPage";
import type { ApiInquiry, ApiSchoolClass, ApiAdminSetup, ApiList, ClassConfig, DrawerForm, LogForm, MorningBriefData, StageTab } from "@/types/admissions";
import { MorningBrief } from "./command-center/MorningBrief";
import { ClassPortfolioGrid } from "./command-center/ClassPortfolioGrid";
import { ClassWorkspace, exportCSV, isVisitToday } from "./command-center/ClassWorkspace";
import AIMessageComposer from "./AIMessageComposer";

function listData<T>(value: ApiList<T> | undefined | null): T[] {
  if (!value) return [];
  return Array.isArray(value) ? value : value.results ?? [];
}

function initialDrawerForm(today: string): DrawerForm {
  const tomorrow = toLocalISODate(new Date(new Date(today + "T00:00:00").getTime() + 864e5));
  return { full_name: "", phone: "", email: "", school_class: "", no_of_child: "1", source: "", reference: "", query_date: today, next_follow_up_date: today, assigned: "", description: "", active_status: "1", note: "", child_name: "", child_dob: "", child_gender: "", parent_occupation: "", previous_school: "", reason_for_change: "", budget_range: "", preferred_contact_time: "", sibling_count: "0", specific_requirements: "", relationship: "", alternate_phone: "", home_area: "", has_sibling_enrolled: "", sibling_name: "", sibling_class_name: "", referred_by: "", preferred_visit_date: tomorrow, preferred_visit_time: "" };
}

const isOverdue = (inq: ApiInquiry, today: string) =>
  inq.active_status === 1 && Boolean(inq.next_follow_up_date) && inq.next_follow_up_date! < today;

/** Every field of the forms as the server saves it. */
function buildPayload(form: DrawerForm): Record<string, unknown> {
  const id = (value: string) => (value ? Number(value) : null);
  return {
    full_name: form.full_name.trim(), phone: form.phone.trim(), email: form.email.trim(),
    description: joinDescription(form), query_date: form.query_date,
    next_follow_up_date: form.next_follow_up_date || null, assigned: form.assigned.trim(),
    reference: id(form.reference), source: id(form.source), school_class: id(form.school_class),
    no_of_child: Number(form.no_of_child) || 1, active_status: Number(form.active_status),
    note: form.note.trim(), child_name: form.child_name.trim(),
    has_sibling_enrolled: form.has_sibling_enrolled, sibling_name: form.sibling_name.trim(),
  };
}

type ParentType = "difficult" | "busy" | "fee_sensitive" | "faq_heavy" | "standard";

function detectParentType(note: string | null | undefined): ParentType {
  const n = (note || "").toLowerCase();
  if (/rude|angry|upset|complain|threaten|difficult|aggressive|shout/.test(n)) return "difficult";
  if (/busy|no time|call back|call me later|not now|tied up|in a meeting/.test(n)) return "busy";
  if (/fee|expensive|costly|afford|budget|price|cheap|discount|scholarship/.test(n)) return "fee_sensitive";
  const qCount = (n.match(/\?/g) || []).length;
  if (qCount >= 2 || /curriculum|syllabus|ratio|extracurricular|how many|what about|is there/.test(n)) return "faq_heavy";
  return "standard";
}

function generateCallScript(inq: ApiInquiry) {
  const grade = gradeLabel(inq.class_name_resolved, "the grade");
  const first = inq.full_name.split(" ")[0] || "the parent";
  const parentType = detectParentType(inq.note);

  if (parentType === "difficult") {
    return [
      { tip: `[Goal] De-escalate first — do NOT push enrollment on this call`, type: "goal" as const },
      { tip: `[Opener] "Hello ${first}, I'm calling personally to address your concerns."`, type: "insight" as const },
      { tip: `[Listen] Let them speak fully without interruption — say "I understand" and "That's valid."`, type: "insight" as const },
      { tip: `[Empathy] "I completely understand your frustration. Let me personally ensure this is resolved."`, type: "question" as const },
      { tip: `[Offer] Offer a direct callback with the Head of Admissions within 24 hours`, type: "objection" as const },
      { tip: `[Close] "Can I schedule a call with our Admissions Head tomorrow at a time that suits you?"`, type: "goal" as const },
    ];
  }

  if (parentType === "busy") {
    return [
      { tip: `[Goal] Land a visit commitment in under 60 seconds — no small talk`, type: "goal" as const },
      { tip: `[Opener] "Hi ${first}, just 30 seconds — I know you're busy. We have a seat opening in ${grade}."`, type: "insight" as const },
      { tip: `[Pitch] One sentence: "Top faculty, strong results, safe campus — your child deserves this."`, type: "insight" as const },
      { tip: `[Ask] "Can we do a 20-minute visit this Saturday? I'll keep it brief and to the point."`, type: "question" as const },
      { tip: `[If no] "I'll WhatsApp you a 1-minute video tour. What time is best to send it?"`, type: "objection" as const },
      { tip: `[After call] Text them immediately to confirm the slot before they forget`, type: "goal" as const },
    ];
  }

  if (parentType === "fee_sensitive") {
    return [
      { tip: `[Goal] Reframe value before touching numbers — never lead with fees`, type: "goal" as const },
      { tip: `[Opener] "Hello ${first}, before we talk fees — let me share what makes us truly worth it."`, type: "insight" as const },
      { tip: `[Value] Highlight outcomes: board results, alumni success, co-curricular achievements`, type: "insight" as const },
      { tip: `[Flex] "We have quarterly payment options and limited merit scholarships available."`, type: "question" as const },
      { tip: `[Compare] "Many parents find fees comparable to private tuition + school separately."`, type: "objection" as const },
      { tip: `[Close] Invite for campus visit: "Come see the facilities — the investment will make sense."`, type: "goal" as const },
    ];
  }

  if (parentType === "faq_heavy") {
    return [
      { tip: `[Goal] Don't answer questions one-by-one — invite to an open Q&A visit instead`, type: "goal" as const },
      { tip: `[Opener] "Hello ${first}, you've asked some great questions. Let me do better — invite you to our open house."`, type: "insight" as const },
      { tip: `[Redirect] "Our Principal and Dept. Heads will answer everything in person with real examples."`, type: "insight" as const },
      { tip: `[Triage] Answer only the 1 most urgent question — defer the rest to the visit`, type: "question" as const },
      { tip: `[Offer] "I'll send our school FAQ brochure now. Let's book a 30-min Q&A visit too."`, type: "objection" as const },
      { tip: `[Close] "When works this week? I'll block time with our Admissions Head personally."`, type: "goal" as const },
    ];
  }

  // Standard script (no strong signal from notes)
  const tips: { tip: string; type: "goal" | "question" | "objection" | "insight" }[] = [
    { tip: `[Goal] Schedule campus visit within 48 hours for ${grade}`, type: "goal" },
  ];
  if (!inq.follow_up_date || inq.status === "new") {
    tips.push({ tip: `[Opener] "Hello! Calling about ${grade} admission. Good time to talk?"`, type: "insight" });
    tips.push({ tip: `[Question] "What made you consider our school for your child?"`, type: "question" });
  } else if (inq.status === "contacted") {
    tips.push({ tip: "[Tip] Reference previous conversation — show continuity.", type: "insight" });
    tips.push({ tip: "[Question] \"What's holding you back from scheduling a campus visit?\"", type: "question" });
  } else if (inq.status === "visited") {
    tips.push({ tip: "[Post-visit] \"How did you find the campus? Any questions on fees?\"", type: "insight" });
  }
  tips.push({ tip: "[Objection] Fees concern: \"We have flexible quarterly payment plans.\"", type: "objection" });
  tips.push({ tip: "[Objection] Distance concern: \"We have transport routes covering most areas.\"", type: "objection" });
  return tips;
}

function generateWhatsAppMessages(inq: ApiInquiry): string[] {
  const firstName = inq.full_name.split(" ")[0] || "there";
  const grade = gradeLabel(inq.class_name_resolved, "your child's grade");
  return [
    `Hello ${firstName}!\n\nThank you for your inquiry about admission for ${grade}.\n\nWe'd love to give you a personal campus tour.\n\nWould you like to schedule a visit this week?\n\nWarm regards,\nAdmissions Team`,
    `Hi ${firstName}!\n\nFriendly reminder about your admission inquiry for ${grade}.\n\nSeats are filling up fast! Book a visit today.\n\nBest wishes,\nAdmissions Team`,
    `Dear ${firstName},\n\nGreat speaking with you about ${grade} admission!\n\nWe offer:\n- Experienced faculty & modern infrastructure\n- Holistic development programs\n- Safe & supportive environment\n\nAdmissions Team`,
  ];
}

function generateAITip(form: DrawerForm, sources: ApiAdminSetup[], classes: ApiSchoolClass[]) {
  const sourceName = sources.find((s) => String(s.id) === form.source)?.name || "";
  const gradeName = gradeLabel(classes.find((c) => String(c.id) === form.school_class)?.name, "");
  const parentFirst = form.full_name.split(" ")[0] || "there";
  let headline = "AI Insight";
  let insight = "Follow up within 24 hours for best conversion rates.";
  if (sourceName.toLowerCase().includes("instagram") || sourceName.toLowerCase().includes("facebook")) {
    headline = "Social Media Lead";
    insight = `Social media leads like ${parentFirst} convert best when contacted within 2 hours.`;
  } else if (sourceName.toLowerCase().includes("word") || sourceName.toLowerCase().includes("mouth")) {
    headline = "Referral Lead";
    insight = `${parentFirst} was referred. Mention the family who sent them.`;
  } else if (sourceName.toLowerCase().includes("google")) {
    headline = "Google Search Lead";
    insight = `${parentFirst} was actively searching - respond within 30 minutes.`;
  }
  if (gradeName) insight += ` Ask about ${gradeName} first.`;
  const visitDate = form.preferred_visit_date ? `on ${form.preferred_visit_date}` : "this week";
  const suggestedMsg = `Hi ${parentFirst}! Thank you for your interest. Can you visit ${visitDate}? We have limited seats for ${gradeName || "the grade"}. - Admissions Team`;
  return { headline, insight, suggestedMsg };
}

function getHealthStatus(seatsFilled: number, capacity: number, overdueCount: number, enquiries: number): ClassConfig["healthStatus"] {
  if (capacity > 0 && seatsFilled / capacity > 0.9) return "urgent";
  if (overdueCount > 10) return "urgent";
  if (enquiries === 0) return "quiet";
  if (overdueCount > 3) return "active";
  return "healthy";
}

const OUTCOMES = [
  { value: "called_interested",     label: "Called - Interested" },
  { value: "called_no_answer",      label: "Called - No Answer" },
  { value: "called_callback",       label: "Called - Callback Requested" },
  { value: "called_not_interested", label: "Called - Not Interested" },
  { value: "whatsapp_sent",         label: "WhatsApp Sent" },
  { value: "visit_scheduled",       label: "Campus Visit Scheduled" },
  { value: "visit_done",            label: "Campus Visit Done" },
  { value: "documents_collected",   label: "Documents Collected" },
];

const STAGE_LABELS: Record<string, string> = {
  new: "New", contacted: "In Conversation", visited: "Decision Pending",
  enrolled: "Converted", waitlisted: "Waitlist", declined: "Cold / Dropped",
};

const BROADCAST_TEMPLATES = {
  followup: "Hi {{name}}! Following up on your inquiry. When would be a good time to talk? - Admissions Team",
  visit:    "Hi {{name}}! We'd like to invite you for a campus visit. Reply with your preferred date. - Admissions Team",
  urgency:  "Hi {{name}}! Limited seats available. Please confirm your interest soon! - Admissions Team",
};

const REQUIRED_DOCS = [
  { key: "birth_cert",    label: "Birth Certificate" },
  { key: "tc",            label: "Transfer Certificate (TC)" },
  { key: "aadhar",        label: "Aadhar Card Copy" },
  { key: "photos",        label: "Passport Photos (4 copies)" },
  { key: "report_card",   label: "Previous Report Card" },
  { key: "address_proof", label: "Address Proof" },
];

const inp = (err = false): React.CSSProperties => ({ width: "100%", height: 36, border: `1px solid ${err ? "#dc2626" : "var(--line, #e5e7eb)"}`, borderRadius: 8, padding: "0 10px", fontSize: 13, fontFamily: "inherit", boxSizing: "border-box" });
const btnPrimary: React.CSSProperties = { height: 36, background: "var(--primary, #4f46e5)", border: "1px solid var(--primary, #4f46e5)", color: "#fff", borderRadius: 8, padding: "0 14px", cursor: "pointer", fontSize: 13, fontWeight: 600, display: "flex", alignItems: "center", gap: 6 };
const btnGhost: React.CSSProperties = { height: 36, background: "transparent", border: "1px solid var(--line, #e5e7eb)", color: "var(--text, #111)", borderRadius: 8, padding: "0 12px", cursor: "pointer", fontSize: 13, display: "flex", alignItems: "center", gap: 6 };
const overlay: React.CSSProperties = { position: "fixed", inset: 0, zIndex: 300, background: "rgba(0,0,0,.5)", display: "flex", alignItems: "center", justifyContent: "center", padding: "16px" };

export function AdmissionsCommandCenter() {
  const router = useRouter();
  const { can } = usePermissions();
  // The student is enrolled on the usual form, opened with this enquiry's details in it.
  const onConvert = can(CONVERT_PERMISSION) ? (inquiry: ApiInquiry) => router.push(convertPath(inquiry.id)) : undefined;
  const today = useMemo(() => toLocalISODate(), []);
  const searchParams = useSearchParams();

  const [inquiries, setInquiries] = useState<ApiInquiry[]>([]);
  const [classes, setClasses] = useState<ApiSchoolClass[]>([]);
  const [sources, setSources] = useState<ApiAdminSetup[]>([]);
  const [references, setReferences] = useState<ApiAdminSetup[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [selectedClassId, setSelectedClassId] = useState<number | null | undefined>(undefined);
  const [forcedStage, setForcedStage] = useState<StageTab | null>(null);

  const [showAdmissionModal, setShowAdmissionModal] = useState(false);
  const [admissionSection, setAdmissionSection] = useState(0);
  // The enquiry being edited and its values as opened, to save only what changed.
  const [editing, setEditing] = useState<{ inquiry: ApiInquiry; before: Record<string, unknown> } | null>(null);
  const [drawerForm, setDrawerForm] = useState<DrawerForm>(initialDrawerForm(toLocalISODate()));
  const [drawerErrors, setDrawerErrors] = useState<Record<string, string>>({});
  const [drawerSaving, setDrawerSaving] = useState(false);
  const [quickAddMode, setQuickAddMode] = useState(true);
  const [dupRecord, setDupRecord] = useState<ApiInquiry | null>(null);
  const [dupMerging, setDupMerging] = useState(false);
  const [duplicateCreateConfirm, setDuplicateCreateConfirm] = useState<{ record: ApiInquiry; payload: Record<string, unknown> } | null>(null);

  const [showLogModal, setShowLogModal] = useState(false);
  const [logInquiry, setLogInquiry] = useState<ApiInquiry | null>(null);
  const [logForm, setLogForm] = useState<LogForm>({ outcome: "", note: "", next_follow_up_date: "" });
  const [logSaving, setLogSaving] = useState(false);

  const [showCallModal, setShowCallModal] = useState(false);
  const [callInquiry, setCallInquiry] = useState<ApiInquiry | null>(null);
  const [callStep, setCallStep] = useState<"contact" | "coaching" | "converted">("contact");
  const [callTips, setCallTips] = useState<{ tip: string; type: "goal" | "question" | "objection" | "insight" }[]>([]);

  const [showWAModal, setShowWAModal] = useState(false);
  const [waInquiry, setWAInquiry] = useState<ApiInquiry | null>(null);
  const [waMessages, setWAMessages] = useState<string[]>([]);
  const [waSelected, setWASelected] = useState(0);
  const [waEdited, setWAEdited] = useState("");
  const [waCopied, setWACopied] = useState(false);

  const [showBroadcastModal, setShowBroadcastModal] = useState(false);
  const [broadcastMsg, setBroadcastMsg] = useState("");
  const [broadcastSending, setBroadcastSending] = useState(false);
  const [broadcastDone, setBroadcastDone] = useState(0);

  const [showDocModal, setShowDocModal] = useState(false);
  const [docInquiry, setDocInquiry] = useState<ApiInquiry | null>(null);
  const [docStatuses, setDocStatuses] = useState<Record<string, string>>({});

  const [aiTip, setAITip] = useState<{ form: DrawerForm; inquiry: ApiInquiry } | null>(null);
  const [globalSearch, setGlobalSearch] = useState("");
  const [showAIComposer, setShowAIComposer] = useState(false);

  const loadAll = async () => {
    setRefreshing(true); setError("");
    const [optionResult, classResult, inquiryResult] = await Promise.allSettled([
      apiRequestWithRefresh<{ data: { sources: ApiAdminSetup[]; references: ApiAdminSetup[] } }>("/api/v1/admissions/inquiries/form-options/"),
      apiRequestWithRefresh<ApiList<ApiSchoolClass>>("/api/v1/core/classes/?page_size=1000"),
      // Every enquiry: the counts, duplicate check and search on this page work on the whole list.
      fetchAllRows<ApiInquiry>("/api/v1/admissions/inquiries/"),
    ]);
    if (optionResult.status === "fulfilled") { setSources(optionResult.value.data.sources); setReferences(optionResult.value.data.references); }
    if (classResult.status === "fulfilled") setClasses(listData(classResult.value));
    if (inquiryResult.status === "fulfilled") setInquiries(inquiryResult.value);
    const failed = [inquiryResult, classResult, optionResult].find((result) => result.status === "rejected");
    if (failed?.status === "rejected") setError(errorText(failed.reason, "Unable to load admissions data. Please check your connection."));
    setLoading(false); setRefreshing(false);
  };

  useEffect(() => { void loadAll(); }, []);

  // Auto-open new enquiry modal when redirected from chatbot with a pre-filled phone
  useEffect(() => {
    const prefillPhone = searchParams?.get("prefill_phone");
    if (!prefillPhone) return;
    const t = toLocalISODate();
    setEditing(null);
    setDrawerForm({ ...initialDrawerForm(t), phone: prefillPhone });
    setDrawerErrors({});
    setAdmissionSection(0);
    setQuickAddMode(true);
    setShowAdmissionModal(true);
  }, [searchParams]);

  const stats = useMemo(() => {
    const total    = inquiries.length;
    const enrolled = inquiries.filter((i) => i.status === "enrolled").length;
    const weekAgo  = toLocalISODate(new Date(Date.now() - 7 * 864e5));
    const newThisWeek = inquiries.filter((i) => i.query_date && i.query_date >= weekAgo).length;
    const overdue  = inquiries.filter((i) => isOverdue(i, today)).length;
    return { total, enrolled, newThisWeek, overdue };
  }, [inquiries, today]);

  const briefData: MorningBriefData = useMemo(() => ({
    newToday:         inquiries.filter((i) => i.query_date === today).length,
    overdueFollowUp:  inquiries.filter((i) => isOverdue(i, today)).length,
    visitsToday:      inquiries.filter((i) => isVisitToday(i, today)).length,
    decisionsPending: inquiries.filter((i) => i.status === "visited" && i.active_status === 1).length,
  }), [inquiries, today]);

  const classConfigs: ClassConfig[] = useMemo(() => classes.map((cls) => {
    const ci = inquiries.filter((i) => i.school_class === cls.id);
    const enrolledCount = ci.filter((i) => i.status === "enrolled").length;
    const pipelineCount = ci.filter((i) => i.active_status === 1).length;
    const overdueCount  = ci.filter((i) => isOverdue(i, today)).length;
    const sections = cls.sections ?? [];
    // Senior classes keep their seats per stream, the others per section. Neither: no seats set.
    const capacity = [...sections, ...(cls.stream_details ?? [])].reduce((sum, part) => sum + (part.capacity ?? 0), 0);
    const seatsFilled = cls.total_students ?? 0;
    return { id: cls.id, name: cls.name, sections, capacity, seatsFilled, totalCount: ci.length, enrolledCount, pipelineCount, overdueCount, healthStatus: getHealthStatus(seatsFilled, capacity, overdueCount, ci.length) };
  }), [classes, inquiries, today]);

  const showWorkspace = selectedClassId !== undefined || globalSearch.trim() !== "";

  /** One-liner that tells the counsellor where to focus — derived purely from existing data, zero API cost */
  const priorityText = useMemo(() => {
    const { overdueFollowUp, newToday, visitsToday, decisionsPending } = briefData;
    if (overdueFollowUp > 0 && visitsToday > 0)
      return `${overdueFollowUp} follow-up${overdueFollowUp > 1 ? "s" : ""} overdue · ${visitsToday} visit${visitsToday > 1 ? "s" : ""} scheduled today — start with overdue.`;
    if (overdueFollowUp > 5)
      return `${overdueFollowUp} follow-ups are overdue — clear these before taking new inquiries.`;
    if (overdueFollowUp > 0)
      return `${overdueFollowUp} follow-up${overdueFollowUp > 1 ? "s" : ""} overdue — reach out before end of day.`;
    if (visitsToday > 0)
      return `${visitsToday} campus visit${visitsToday > 1 ? "s" : ""} today — confirm time slots and prepare welcome kits.`;
    if (decisionsPending > 0)
      return `${decisionsPending} application${decisionsPending > 1 ? "s" : ""} awaiting a decision — follow up to close.`;
    if (newToday > 0)
      return `${newToday} new inquiry${newToday > 1 ? "s" : ""} today — respond within 30 minutes for best conversion.`;
    return "All clear — great time to proactively reach out to cold leads.";
  }, [briefData]);

  const openNewAdmission = () => {
    setEditing(null); setDrawerForm(initialDrawerForm(today)); setDrawerErrors({}); setDupRecord(null); setAdmissionSection(0); setQuickAddMode(true); setShowAdmissionModal(true);
  };

  const openEditAdmission = (inq: ApiInquiry) => {
    const { message, details } = splitDescription(inq.description);
    const form: DrawerForm = {
      ...initialDrawerForm(today), preferred_visit_date: "", ...details,
      full_name: inq.full_name || "", phone: inq.phone || "", email: inq.email || "",
      school_class: inq.school_class ? String(inq.school_class) : "",
      no_of_child: String(inq.no_of_child || 1), source: inq.source ? String(inq.source) : "",
      reference: inq.reference ? String(inq.reference) : "", query_date: inq.query_date || today,
      next_follow_up_date: inq.next_follow_up_date || "", assigned: inq.assigned || "",
      description: message, active_status: String(inq.active_status) === "2" ? "2" : "1",
      note: inq.note || "",
      child_name: inq.child_name || details.child_name || "",
      has_sibling_enrolled: inq.has_sibling_enrolled || details.has_sibling_enrolled || "",
      sibling_name: inq.sibling_name || details.sibling_name || "",
    };
    setEditing({ inquiry: inq, before: buildPayload(form) });
    setDrawerForm(form); setDupRecord(null);
    setDrawerErrors({}); setAdmissionSection(0); setShowAdmissionModal(true);
  };

  const setDf = (key: keyof DrawerForm, val: string) => setDrawerForm((prev) => ({ ...prev, [key]: val }));

  const validateDrawer = () => {
    const errs: Record<string, string> = {};
    if (!drawerForm.full_name.trim()) errs.full_name = "Name is required.";
    else if (!/^[A-Za-z\s\-']+$/.test(drawerForm.full_name)) errs.full_name = "Name can only contain letters.";
    if (!drawerForm.phone.trim()) errs.phone = "Phone is required.";
    else if (!/^[6-9]\d{9}$/.test(drawerForm.phone)) errs.phone = "Enter a valid 10-digit Indian mobile number.";
    // An older enquiry that never had these can still be corrected.
    if (!drawerForm.assigned.trim() && (!editing || editing.inquiry.assigned)) errs.assigned = "Assigned To is required.";
    if (!drawerForm.reference && references.length > 0 && (!editing || editing.inquiry.reference)) errs.reference = "Reference is required.";
    if (!drawerForm.query_date) errs.query_date = "Query date is required.";
    if (!drawerForm.next_follow_up_date && drawerForm.active_status === "1") errs.next_follow_up_date = "Next follow-up date is required.";
    return errs;
  };

  const findDuplicateInquiryByPhone = (phone?: string) => {
    const normalized = String(phone || "").trim();
    if (!normalized) return null;
    return inquiries.find((i) => i.phone === normalized) || null;
  };

  /** Shows each message at its field, and opens the step that holds the first one. */
  const showErrors = (errs: Record<string, string>) => {
    setDrawerErrors(errs);
    if (quickAddMode && !editing) return;
    const steps = [["full_name", "phone", "email"], ["child_name", "school_class", "no_of_child"]];
    const step = steps.findIndex((fields) => fields.some((field) => errs[field]));
    setAdmissionSection(step === -1 ? 2 : step);
  };

  const finishSave = async (payload: Record<string, unknown>) => {
    setDrawerSaving(true);
    try {
      if (editing) {
        // Only what was changed: a date or number saved long ago is not checked again.
        const changes = Object.fromEntries(Object.entries(payload).filter(([key, value]) => value !== editing.before[key]));
        if (Object.keys(changes).length > 0) await saveEnquiry(changes, editing.inquiry.id);
        toast.success("Enquiry updated.", { autoClose: 3000 });
      } else {
        const created = await saveEnquiry(payload);
        toast.success("Enquiry added.", { autoClose: 3000 });
        setAITip({ form: { ...drawerForm }, inquiry: created });
      }
      setShowAdmissionModal(false); setDuplicateCreateConfirm(null); void loadAll();
    } catch (error) {
      const { non_field_errors: _all, detail: _detail, ...errs } = fieldErrors(error);
      setDuplicateCreateConfirm(null);
      if (Object.keys(errs).length > 0) showErrors(errs);
      toast.error(errorText(error, editing ? "Unable to update this enquiry." : "Unable to add this enquiry."), { autoClose: 5000 });
    } finally {
      setDrawerSaving(false);
    }
  };

  const submitDrawer = (e: FormEvent) => {
    e.preventDefault();
    const quick = quickAddMode && !editing;
    const errs = validateDrawer();
    if (quick) { delete errs.assigned; delete errs.reference; }
    if (Object.keys(errs).length > 0) { showErrors(errs); return; }
    // The quick form does not show a visit date, so it must not save the one the full form suggests.
    const payload = buildPayload(quick ? { ...drawerForm, preferred_visit_date: "" } : drawerForm);
    const duplicate = editing ? null : findDuplicateInquiryByPhone(drawerForm.phone);
    if (duplicate) { setDuplicateCreateConfirm({ record: duplicate, payload }); return; }
    void finishSave(payload);
  };

  const mergeIntoExisting = async (existing: ApiInquiry) => {
    const next = buildPayload({ ...drawerForm, preferred_visit_date: "" });
    const note = drawerForm.note.trim();
    const patch: Record<string, unknown> = { next_follow_up_date: next.next_follow_up_date };
    for (const key of ["child_name", "email", "assigned"]) if (next[key]) patch[key] = next[key];
    for (const key of ["school_class", "source", "reference", "description"] as const) if (next[key] && !existing[key]) patch[key] = next[key];
    if (note) patch.note = existing.note ? `${existing.note}\n[Merged] ${note}` : note;
    setDupMerging(true);
    try {
      const merged = await saveEnquiry(patch, existing.id);
      toast.success("Merged into the existing enquiry.", { autoClose: 3000 });
      void loadAll();
      openEditAdmission(merged);
    } catch (error) {
      toast.error(errorText(error, "Merge failed."));
    } finally {
      setDupMerging(false);
    }
  };

  const openLogFor = (inq: ApiInquiry, outcome = "", note = "") => {
    setLogInquiry(inq); setLogForm({ outcome, note, next_follow_up_date: toLocalISODate(new Date(Date.now() + 2 * 864e5)) }); setShowLogModal(true);
  };
  /** Opens WhatsApp, then asks for the next date, so the message is recorded as well. */
  const openWhatsApp = (inq: ApiInquiry, text: string, note: string) => {
    window.open(`https://wa.me/91${inq.phone}?text=${encodeURIComponent(text)}`, "_blank");
    openLogFor(inq, "whatsapp_sent", note);
  };

  const openLogModal = (inq: ApiInquiry) => openLogFor(inq);

  const submitLog = async () => {
    if (!logInquiry) return;
    if (!logForm.outcome) { toast.error("Please select an outcome."); return; }
    try {
      setLogSaving(true);
      await logContact(logInquiry.id, { ...logForm, next_follow_up_date: logForm.next_follow_up_date || null });
      toast.success("Contact logged!", { autoClose: 2500 }); setShowLogModal(false); void loadAll();
    } catch (error) { toast.error(errorText(error, "Failed to log contact. Please try again.")); }
    finally { setLogSaving(false); }
  };

  const openCallModal = (inq: ApiInquiry) => { setCallInquiry(inq); setCallStep("contact"); setCallTips(generateCallScript(inq)); setShowCallModal(true); };
  const handleCallPlaced = (method: "app" | "desk") => { if (method === "app" && callInquiry?.phone) window.location.href = `tel:${callInquiry.phone}`; setCallStep("coaching"); };
  const handleCallOutcome = async (outcome: "converted" | "log") => {
    if (!callInquiry) return;
    if (outcome === "log") { setShowCallModal(false); setCallStep("contact"); openLogModal(callInquiry); return; }
    setLogSaving(true);
    try {
      await logContact(callInquiry.id, { outcome: "called_interested", note: "Ready to join", next_follow_up_date: today });
      setCallStep("converted"); void loadAll();
    } catch (error) {
      toast.error(errorText(error, "Could not save this call. Please try again."));
    } finally { setLogSaving(false); }
  };
  const handleConversionChoice = (choiceKey: string) => {
    if (!callInquiry) return;
    const msgMap: Record<string, string> = {
      fee_structure: `Dear ${callInquiry.full_name.split(" ")[0]},\n\nCongratulations on your admission!\n\nFee structure: [Fee details to be shared]\n\nPayment modes: Online / DD / Challan\n\nAdmissions Team`,
      school_tour: `Dear ${callInquiry.full_name.split(" ")[0]},\n\nWelcome to our school family!\n\nTours available Mon-Fri 9AM-12PM, Sat 9AM-11AM.\n\nPlease reply with your preferred date!\n\nAdmissions Team`,
      parent_visit: `Dear ${callInquiry.full_name.split(" ")[0]},\n\nThank you for choosing us!\n\nMeetings: Weekdays 10AM-4PM, Sat 10AM-12PM.\n\nPlease confirm your preferred time!\n\nAdmissions Team`,
      document_collection: `Dear ${callInquiry.full_name.split(" ")[0]},\n\nDocuments needed:\n- Birth certificate\n- Previous school TC\n- Report card (last 2 years)\n- 4 passport photos\n- Aadhar card copy\n\nAdmissions Team`,
      form_filling: `Dear ${callInquiry.full_name.split(" ")[0]},\n\nPlease fill the official enrollment form.\n\nOur team will guide you. Contact us to schedule.\n\nAdmissions Team`,
    };
    setShowCallModal(false); setCallStep("contact");
    if (callInquiry.phone && msgMap[choiceKey]) openWhatsApp(callInquiry, msgMap[choiceKey], "Message sent to a family ready to join");
  };

  const openWAModal = (inq: ApiInquiry) => {
    if (!inq.phone) { toast.error("No phone number available."); return; }
    const msgs = generateWhatsAppMessages(inq);
    setWAInquiry(inq); setWAMessages(msgs); setWASelected(0); setWAEdited(msgs[0]); setWACopied(false); setShowWAModal(true);
  };
  const copyWAMessage = async () => {
    try { await navigator.clipboard.writeText(waEdited); setWACopied(true); setTimeout(() => setWACopied(false), 2000); toast.success("Message copied!", { autoClose: 1500 }); }
    catch (error) { toast.error("Copy failed. Select and copy manually."); }
  };
  const sendWADirect = () => {
    if (!waInquiry?.phone) return;
    setShowWAModal(false);
    openWhatsApp(waInquiry, waEdited, "WhatsApp sent via Command Center");
  };

  const shownInquiries = globalSearch
    ? inquiries.filter((i) => [i.full_name, i.child_name ?? "", i.phone].some((text) => text.toLowerCase().includes(globalSearch.trim().toLowerCase())))
    : inquiries;

  /** Under the phone field of both forms, as soon as the number turns out to be known. */
  const duplicateBox = dupRecord && (
      <div style={{ marginTop: 6, display: "flex", gap: 6, flexWrap: "wrap" }}>
        <button
          type="button"
          onClick={() => { setShowAdmissionModal(false); setDupRecord(null); openEditAdmission(dupRecord); }}
          style={{ fontSize: 11, fontWeight: 600, color: "#4f46e5", background: "#eff6ff", border: "1px solid #c7d2fe", borderRadius: 6, padding: "4px 10px", cursor: "pointer" }}
        >
          👤 Open existing record →
        </button>
        <button
          type="button"
          disabled={dupMerging}
          onClick={() => void mergeIntoExisting(dupRecord)}
          style={{ fontSize: 11, fontWeight: 600, color: "#ffffff", background: dupMerging ? "#94a3b8" : "#f97316", border: "none", borderRadius: 6, padding: "4px 10px", cursor: dupMerging ? "not-allowed" : "pointer" }}
        >
          {dupMerging ? "Merging…" : "🔀 Merge into existing"}
        </button>
      </div>
    );
  const checkDuplicate = () => { if (!editing && /^[6-9]\d{9}$/.test(drawerForm.phone)) setDupRecord(findDuplicateInquiryByPhone(drawerForm.phone)); };

  return (
    <div style={{ fontFamily: "inherit" }}>
      <ToastContainer position="top-right" newestOnTop />
      {error && (<div className="mx-4 mt-3 px-4 py-3 bg-red-50 border border-red-200 rounded-xl text-red-700 text-sm flex items-center gap-2">{error}<button onClick={() => void loadAll()} className="ml-2 underline">Retry</button></div>)}
      <div className="erp-page">
        {loading ? (
          <div className="erp-frame space-y-4">
            {[1, 2, 3].map((i) => (<div key={i} className="animate-pulse"><div className="h-6 bg-gray-100 rounded-lg w-48 mb-3" /><div className="grid grid-cols-4 gap-3">{[1,2,3,4].map((j) => <div key={j} className="h-20 bg-gray-50 rounded-xl" />)}</div></div>))}
          </div>
        ) : (
          <div className="erp-frame">

            {/* Page title + actions row */}
            <ErpTitle
              title="Admissions"
              accent="Command Center"
              sub={`${stats.total} enquiries · ${stats.newThisWeek} this week · ${stats.enrolled} converted${stats.overdue > 0 ? ` · ${stats.overdue} overdue` : ""}`}
              actions={<>
                <div className="relative">
                  <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
                  <input value={globalSearch} onChange={(e) => setGlobalSearch(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && selectedClassId === undefined) setSelectedClassId(null); }} placeholder="Search name, phone..." aria-label="Search enquiries" className="pl-8 pr-3 py-1.5 text-sm border border-gray-200 rounded-lg w-44 focus:outline-none focus:ring-2 focus:ring-indigo-500" />
                </div>
                <button type="button" onClick={() => void loadAll()} disabled={refreshing} title="Refresh" aria-label="Refresh" className="erp-btn"><RefreshCw size={14} className={refreshing ? "animate-spin" : undefined} /></button>
                <button type="button" onClick={() => exportCSV(shownInquiries, "all_enquiries.csv")} disabled={shownInquiries.length === 0} className="erp-btn"><Download size={13} /> Export</button>
                <button type="button" onClick={openNewAdmission} className="erp-btn erp-btn--primary"><Plus size={13} /> New Enquiry</button>
              </>}
            />

            <MorningBrief data={briefData} onCardClick={(stage: StageTab) => {
              // Show all-classes workspace and jump to the relevant stage
              setSelectedClassId(null);
              setForcedStage(stage);
              // Reset forcedStage after one tick so next manual tab click works normally
              setTimeout(() => setForcedStage(null), 200);
            }} isLoading={loading} priorityText={priorityText} />
            <div className="border-t border-gray-100 my-1" />
            <ClassPortfolioGrid classes={classConfigs} selectedClassId={selectedClassId ?? null} onSelectClass={(id) => setSelectedClassId(id)} onClassesUpdated={() => void loadAll()} isLoading={loading} />
            <AnimatePresence>
              {showWorkspace && (<><div className="border-t border-gray-100 my-1" />
                <ClassWorkspace
                  selectedClassId={selectedClassId ?? null}
                  classes={classes}
                  allInquiries={shownInquiries}
                  today={today}
                  onOpenLog={openLogModal}
                  onOpenCall={openCallModal}
                  onOpenWA={openWAModal}
                  onEdit={openEditAdmission}
                  onNewInquiry={openNewAdmission}
                  onReload={() => void loadAll()}
                  onConvert={onConvert}
                  forcedStage={forcedStage}
                  classConfig={selectedClassId != null ? classConfigs.find((c) => c.id === selectedClassId) : undefined}
                />
              </>)}
            </AnimatePresence>
          </div>
        )}
      </div>

      {/* LOG MODAL */}
      {duplicateCreateConfirm && (
        <div style={{ position: "fixed", inset: 0, zIndex: 350, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
          <div style={{ position: "absolute", inset: 0, background: "rgba(0,0,0,.5)" }} onClick={() => { setDuplicateCreateConfirm(null); }} />
          <div style={{ position: "relative", width: "min(520px, 100%)", background: "#fff", borderRadius: 16, boxShadow: "0 20px 60px rgba(0,0,0,.25)", overflow: "hidden" }}>
            <div style={{ padding: "18px 22px", background: "var(--primary, #4f46e5)", color: "#fff", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div>
                <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700 }}>Duplicate phone detected</h3>
                <p style={{ margin: "4px 0 0", fontSize: 12, opacity: 0.9 }}>The phone number is already used by an existing enquiry.</p>
              </div>
              <button onClick={() => { setDuplicateCreateConfirm(null); }} style={{ background: "rgba(255,255,255,.2)", border: "none", cursor: "pointer", borderRadius: 8, padding: 6, color: "#fff", display: "flex" }}><X size={18} /></button>
            </div>
            <div style={{ padding: 20, display: "flex", flexDirection: "column", gap: 16 }}>
              <div style={{ fontSize: 13, color: "#1f2937" }}>{`${duplicateCreateConfirm.record.full_name}${duplicateCreateConfirm.record.class_name_resolved ? ` · ${gradeLabel(duplicateCreateConfirm.record.class_name_resolved, "")}` : ""} · ${STAGE_LABELS[duplicateCreateConfirm.record.status] ?? duplicateCreateConfirm.record.status} already uses this number. Continue only for another child of the same family.`}</div>
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                <button type="button" onClick={() => { setDuplicateCreateConfirm(null); }} style={{ flex: 1, minWidth: 120, height: 38, background: "#f3f4f6", border: "1px solid #d1d5db", borderRadius: 8, color: "#111", cursor: "pointer", fontWeight: 600 }}>Cancel</button>
                <button type="button" disabled={drawerSaving} onClick={() => void finishSave(duplicateCreateConfirm.payload)} style={{ flex: 1, minWidth: 120, height: 38, background: drawerSaving ? "#94a3b8" : "var(--primary, #4f46e5)", border: "none", borderRadius: 8, color: "#fff", cursor: drawerSaving ? "not-allowed" : "pointer", fontWeight: 600 }}>
                  {drawerSaving ? "Saving…" : "Continue"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {showLogModal && logInquiry && (
        <div style={{ position: "fixed", inset: 0, zIndex: 300, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
          <div style={{ position: "absolute", inset: 0, background: "rgba(0,0,0,.5)" }} onClick={() => setShowLogModal(false)} />
          <div style={{ position: "relative", width: "min(460px, 100%)", background: "#fff", borderRadius: 16, boxShadow: "0 20px 60px rgba(0,0,0,.25)", overflow: "hidden" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "16px 20px", background: "var(--primary, #4f46e5)", color: "#fff" }}>
              <div><h3 style={{ margin: 0, fontSize: 15, fontWeight: 700 }}>Log Contact Update</h3><p style={{ margin: "2px 0 0", fontSize: 12, opacity: 0.85 }}>{logInquiry.full_name}</p></div>
              <button onClick={() => setShowLogModal(false)} style={{ background: "rgba(255,255,255,.2)", border: "none", cursor: "pointer", borderRadius: 8, padding: 6, display: "flex", color: "#fff" }}><X size={18} /></button>
            </div>
            <div style={{ padding: 20, display: "flex", flexDirection: "column", gap: 14 }}>
              <div>
                <label style={{ display: "block", fontSize: 12, fontWeight: 600, marginBottom: 4 }}>Outcome *</label>
                <select value={logForm.outcome} onChange={(e) => setLogForm((f) => ({ ...f, outcome: e.target.value }))} style={{ ...inp(), background: "#fff", width: "100%" }}>
                  <option value="">Select outcome...</option>
                  {OUTCOMES.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              </div>
              <div>
                <label style={{ display: "block", fontSize: 12, fontWeight: 600, marginBottom: 4 }}>Note (optional)</label>
                <textarea value={logForm.note} onChange={(e) => setLogForm((f) => ({ ...f, note: e.target.value }))} placeholder="What was discussed?" style={{ ...inp(), height: 72, padding: "8px 10px", resize: "vertical" as const, width: "100%" }} />
              </div>
              <div>
                <label style={{ display: "block", fontSize: 12, fontWeight: 600, marginBottom: 4 }}>Next Follow-up Date</label>
                <input type="date" value={logForm.next_follow_up_date} onChange={(e) => setLogForm((f) => ({ ...f, next_follow_up_date: e.target.value }))} style={inp()} />
              </div>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {[{ label: "+1 day", days: 1 }, { label: "+2 days", days: 2 }, { label: "+1 week", days: 7 }, { label: "+2 weeks", days: 14 }].map(({ label, days }) => (
                  <button key={days} onClick={() => setLogForm((f) => ({ ...f, next_follow_up_date: toLocalISODate(new Date(Date.now() + days * 864e5)) }))} style={{ fontSize: 11, padding: "3px 9px", borderRadius: 6, border: "1px solid var(--line, #e5e7eb)", background: "transparent", cursor: "pointer" }}>{label}</button>
                ))}
              </div>
            </div>
            <div style={{ display: "flex", gap: 8, padding: "12px 20px", borderTop: "1px solid var(--line, #e5e7eb)", background: "#f8fafc" }}>
              <button onClick={() => void submitLog()} disabled={logSaving} style={{ ...btnPrimary, flex: 1, justifyContent: "center" }}>{logSaving ? "Saving..." : "Save Log"}</button>
              <button onClick={() => setShowLogModal(false)} style={{ ...btnGhost, flex: 1, justifyContent: "center" }}>Cancel</button>
            </div>
          </div>
        </div>
      )}

      {/* CALL FLOW MODAL */}
      {showCallModal && callInquiry && (
        <div style={overlay}>
          <div style={{ position: "relative", width: "min(500px, 100%)", background: "#fff", borderRadius: 16, boxShadow: "0 20px 60px rgba(0,0,0,.3)", overflow: "hidden", maxHeight: "90vh", overflowY: "auto" }}>
            {callStep === "contact" && (<>
              <div style={{ padding: "16px 20px", background: "linear-gradient(135deg,#059669,#10b981)", color: "#fff", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <div><h3 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>Ready to Call</h3><p style={{ margin: "2px 0 0", fontSize: 12, opacity: 0.9 }}>Review contact details before dialing</p></div>
                <button onClick={() => setShowCallModal(false)} style={{ background: "rgba(255,255,255,.2)", border: "none", cursor: "pointer", borderRadius: 8, padding: 6, color: "#fff", display: "flex" }}><X size={18} /></button>
              </div>
              <div style={{ padding: 20 }}>
                <div style={{ background: "#f0fdf4", border: "2px solid #10b981", borderRadius: 12, padding: 16, marginBottom: 16 }}>
                  <div style={{ fontSize: 18, fontWeight: 800, color: "#065f46" }}>{callInquiry.full_name}</div>
                  <div style={{ fontSize: 14, color: "#047857", fontWeight: 700 }}>Phone: {callInquiry.phone}</div>
                  {callInquiry.class_name_resolved && <div style={{ fontSize: 13, color: "#059669" }}>Grade: {callInquiry.class_name_resolved}</div>}
                </div>
                <div style={{ display: "flex", gap: 10 }}>
                  <button onClick={() => handleCallPlaced("app")} style={{ flex: 1, height: 42, background: "#059669", border: "none", color: "#fff", borderRadius: 10, fontSize: 14, fontWeight: 700, cursor: "pointer" }}>Call via App</button>
                  <button onClick={() => handleCallPlaced("desk")} style={{ flex: 1, height: 42, background: "#eff6ff", border: "1px solid #bfdbfe", color: "#4f46e5", borderRadius: 10, fontSize: 14, fontWeight: 700, cursor: "pointer" }}>Landline / Desk</button>
                </div>
              </div>
            </>)}
            {callStep === "coaching" && (<>
              <div style={{ padding: "16px 20px", background: "linear-gradient(135deg,#6d28d9,#7c3aed)", color: "#fff", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}><Sparkles size={20} /><h3 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>AI Call Coach</h3></div>
                <button onClick={() => { setShowCallModal(false); setCallStep("contact"); }} style={{ background: "rgba(255,255,255,.2)", border: "none", cursor: "pointer", borderRadius: 8, padding: 6, color: "#fff", display: "flex" }}><X size={18} /></button>
              </div>
              <div style={{ padding: 20, display: "flex", flexDirection: "column", gap: 8 }}>
                {callTips.map((tip, i) => {
                  const tc: Record<string, { bg: string; border: string; color: string }> = { goal: { bg: "#eff6ff", border: "#bfdbfe", color: "#1d4ed8" }, question: { bg: "#f0fdf4", border: "#bbf7d0", color: "#047857" }, objection: { bg: "#fefce8", border: "#fde68a", color: "#92400e" }, insight: { bg: "#f5f3ff", border: "#ddd6fe", color: "#6d28d9" } };
                  const c = tc[tip.type];
                  return <div key={i} style={{ padding: "8px 12px", background: c.bg, border: `1px solid ${c.border}`, borderRadius: 8 }}><span style={{ fontSize: 12, color: c.color }}>{tip.tip}</span></div>;
                })}
                <div style={{ display: "flex", gap: 10, marginTop: 8 }}>
                  <button disabled={logSaving} onClick={() => void handleCallOutcome("converted")} style={{ flex: 1, height: 42, background: "#059669", border: "none", color: "#fff", borderRadius: 10, fontSize: 14, fontWeight: 700, cursor: "pointer" }}>{logSaving ? "Saving..." : "Ready to Join"}</button>
                  <button onClick={() => void handleCallOutcome("log")} style={{ flex: 1, height: 42, background: "#eff6ff", border: "1px solid #bfdbfe", color: "#4f46e5", borderRadius: 10, fontSize: 14, fontWeight: 700, cursor: "pointer" }}>Log Update</button>
                </div>
              </div>
            </>)}
            {callStep === "converted" && (<>
              <div style={{ padding: "16px 20px", background: "linear-gradient(135deg,#059669,#10b981)", color: "#fff", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <div><h3 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>The family is ready to join!</h3></div>
                <button onClick={() => { setShowCallModal(false); setCallStep("contact"); }} style={{ background: "rgba(255,255,255,.2)", border: "none", cursor: "pointer", borderRadius: 8, padding: 6, color: "#fff", display: "flex" }}><X size={18} /></button>
              </div>
              <div style={{ padding: 20 }}>
                {onConvert && callInquiry && !callInquiry.students?.length && (
                  <button type="button" className="erp-btn erp-btn--primary" onClick={() => onConvert(callInquiry)} style={{ width: "100%", justifyContent: "center", marginBottom: 12 }}>
                    <GraduationCap size={16} /> Convert to Student
                  </button>
                )}
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {[{ key: "fee_structure", label: "Share Fee Structure" }, { key: "school_tour", label: "Book School Tour" }, { key: "parent_visit", label: "Parent Meet Appointment" }, { key: "document_collection", label: "Document Checklist" }, { key: "form_filling", label: "Enrollment Form" }].map((opt) => (
                    <button key={opt.key} onClick={() => handleConversionChoice(opt.key)} style={{ height: 44, border: "1px solid var(--line, #e5e7eb)", borderRadius: 10, background: "#f8fafc", fontSize: 13, fontWeight: 600, cursor: "pointer", display: "flex", alignItems: "center", gap: 10, padding: "0 16px" }}>
                      {opt.label}<span style={{ marginLeft: "auto", fontSize: 11, color: "#16a34a", fontWeight: 700 }}>Send via WA</span>
                    </button>
                  ))}
                </div>
              </div>
            </>)}
          </div>
        </div>
      )}

      {/* WHATSAPP MODAL */}
      {showWAModal && waInquiry && (
        <div style={overlay}>
          <div style={{ position: "relative", width: "min(540px, 100%)", background: "#fff", borderRadius: 16, boxShadow: "0 20px 60px rgba(0,0,0,.3)", overflow: "hidden", maxHeight: "92vh", overflowY: "auto" }}>
            <div style={{ padding: "16px 20px", background: "linear-gradient(135deg,#15803d,#16a34a)", color: "#fff", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}><MessageSquare size={20} /><h3 style={{ margin: 0, fontSize: 15, fontWeight: 700 }}>WhatsApp Composer — {waInquiry.full_name}</h3></div>
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <button
                  onClick={() => { setShowWAModal(false); setShowAIComposer(true); }}
                  title="Let AI draft a personalised message using this lead's full history"
                  style={{ background: "rgba(255,255,255,.15)", border: "1px solid rgba(255,255,255,.4)", cursor: "pointer", borderRadius: 8, padding: "4px 10px", color: "#fff", fontSize: 12, fontWeight: 700, display: "flex", alignItems: "center", gap: 4 }}
                ><Sparkles size={12} /> AI Compose</button>
                <button onClick={() => setShowWAModal(false)} style={{ background: "rgba(255,255,255,.2)", border: "none", cursor: "pointer", borderRadius: 8, padding: 6, color: "#fff", display: "flex" }}><X size={18} /></button>
              </div>
            </div>
            <div style={{ padding: 20 }}>
              <div style={{ display: "flex", flexDirection: "column", gap: 6, marginBottom: 14 }}>
                {waMessages.map((msg, i) => (
                  <button key={i} onClick={() => { setWASelected(i); setWAEdited(msg); }} style={{ textAlign: "left", padding: "8px 12px", borderRadius: 8, border: `1.5px solid ${waSelected === i ? "#16a34a" : "var(--line, #e5e7eb)"}`, background: waSelected === i ? "#f0fdf4" : "#fff", cursor: "pointer", fontSize: 12 }}>
                    <span style={{ fontWeight: 700 }}>Template {i + 1}</span><span style={{ color: "#6b7280", marginLeft: 6 }}>{msg.slice(0, 100)}...</span>
                  </button>
                ))}
              </div>
              <textarea value={waEdited} onChange={(e) => setWAEdited(e.target.value)} style={{ width: "100%", minHeight: 160, border: "1px solid var(--line, #e5e7eb)", borderRadius: 8, padding: "10px 12px", fontSize: 13, fontFamily: "inherit", resize: "vertical" as const, boxSizing: "border-box" as const }} />
              <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
                <button onClick={() => void copyWAMessage()} style={{ height: 40, padding: "0 16px", border: "1px solid var(--line, #e5e7eb)", borderRadius: 8, background: waCopied ? "#f0fdf4" : "#fff", color: waCopied ? "#059669" : "var(--text)", cursor: "pointer", fontSize: 13, fontWeight: 600, display: "flex", alignItems: "center", gap: 5 }}>{waCopied ? <CheckCircle2 size={14} /> : <Copy size={14} />}{waCopied ? "Copied!" : "Copy"}</button>
                <button onClick={sendWADirect} style={{ flex: 1, height: 40, background: "#16a34a", border: "none", color: "#fff", borderRadius: 8, fontSize: 13, fontWeight: 700, cursor: "pointer" }}>Open WhatsApp</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* AI MESSAGE COMPOSER (T1) — real AI endpoint, auto-logs on send */}
      {showAIComposer && waInquiry && (
        <AIMessageComposer
          lead={waInquiry}
          channel="whatsapp"
          onClose={() => setShowAIComposer(false)}
          onSent={() => {
            setShowAIComposer(false);
            toast.success("WhatsApp sent and recorded.", { autoClose: 3000 });
            void loadAll();
          }}
        />
      )}

      {/* ADMISSION FORM MODAL */}
      {showAdmissionModal && (
        <div style={overlay}>
          <div style={{ position: "relative", width: "min(600px, 100%)", background: "#fff", borderRadius: 16, boxShadow: "0 20px 60px rgba(0,0,0,.3)", overflow: "hidden", maxHeight: "92vh", display: "flex", flexDirection: "column" }}>
            <div style={{ padding: "16px 20px", background: "var(--primary, #4f46e5)", color: "#fff", display: "flex", justifyContent: "space-between", alignItems: "center", flexShrink: 0 }}>
              <div>
                <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>{editing ? "Edit Enquiry" : "New Enquiry"}</h2>
                {!editing && <p style={{ margin: "2px 0 0", fontSize: 11, opacity: 0.8 }}>Quick Add captures in 10 seconds · Full form adds more detail</p>}
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                {/* Quick Add / Full Form toggle — only for new inquiries */}
                {!editing && (
                  <div style={{ display: "flex", background: "rgba(255,255,255,.15)", borderRadius: 8, padding: 2 }}>
                    <button
                      type="button"
                      onClick={() => setQuickAddMode(true)}
                      style={{ padding: "4px 10px", borderRadius: 6, border: "none", cursor: "pointer", fontSize: 11, fontWeight: 700, background: quickAddMode ? "#fff" : "transparent", color: quickAddMode ? "var(--primary, #4f46e5)" : "rgba(255,255,255,.85)", transition: "all 0.15s" }}
                    >⚡ Quick</button>
                    <button
                      type="button"
                      onClick={() => { setQuickAddMode(false); setAdmissionSection(0); }}
                      style={{ padding: "4px 10px", borderRadius: 6, border: "none", cursor: "pointer", fontSize: 11, fontWeight: 700, background: !quickAddMode ? "#fff" : "transparent", color: !quickAddMode ? "var(--primary, #4f46e5)" : "rgba(255,255,255,.85)", transition: "all 0.15s" }}
                    >📋 Full</button>
                  </div>
                )}
                <button onClick={() => setShowAdmissionModal(false)} style={{ background: "rgba(255,255,255,.2)", border: "none", cursor: "pointer", borderRadius: 8, padding: 6, color: "#fff", display: "flex" }}><X size={18} /></button>
              </div>
            </div>

            {/* Full form — 3-step stepper (only when not quickAddMode or editing) */}
            {(!quickAddMode || editing) && (
              <div style={{ display: "flex", alignItems: "center", justifyContent: "center", padding: "14px 20px", background: "#f8fafc", borderBottom: "1px solid var(--line, #e5e7eb)", flexShrink: 0 }}>
                {[{ label: "Parent/Guardian" }, { label: "Child Details" }, { label: "Preferences" }].map((step, i) => (
                  <div key={i} style={{ display: "flex", alignItems: "center" }}>
                    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 4 }}>
                      <div style={{ width: 28, height: 28, borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 12, fontWeight: 700, background: i <= admissionSection ? "var(--primary, #4f46e5)" : "#fff", color: i <= admissionSection ? "#fff" : "#6b7280", border: i <= admissionSection ? "2px solid var(--primary, #4f46e5)" : "2px solid #d1d5db" }}>{i + 1}</div>
                      <span style={{ fontSize: 10, fontWeight: i === admissionSection ? 700 : 500, color: i <= admissionSection ? "var(--primary, #4f46e5)" : "#6b7280", whiteSpace: "nowrap" }}>{step.label}</span>
                    </div>
                    {i < 2 && <div style={{ width: 40, height: 2, background: i < admissionSection ? "var(--primary, #4f46e5)" : "#d1d5db", margin: "0 8px", marginBottom: 18 }} />}
                  </div>
                ))}
              </div>
            )}
            <form noValidate onSubmit={submitDrawer} style={{ flex: 1, overflowY: "auto", padding: 20 }}>

              {/* ⚡ Quick Add form — 5 essential fields, flat, no wizard */}
              {quickAddMode && !editing && (
                <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                  <div style={{ background: "var(--pu-soft)", border: "1px solid var(--erp-line)", borderRadius: 10, padding: "10px 14px", fontSize: 12, color: "var(--pu-deep)" }}>
                    <strong>Quick Add</strong> — capture a lead in seconds. Add more details later with Edit.
                  </div>
                  <PopField label="Parent / Guardian Name *" error={drawerErrors.full_name}>
                    <input value={drawerForm.full_name} onChange={(e) => setDf("full_name", e.target.value)} style={inp(Boolean(drawerErrors.full_name))} placeholder="e.g. Rahul Sharma" autoFocus />
                  </PopField>
                  <PopField label="Mobile Number *" error={drawerErrors.phone}>
                    <div style={{ display: "flex", gap: 6 }}>
                      <span style={{ width: 48, height: 36, border: "1px solid var(--line)", borderRadius: 8, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 12, fontWeight: 600, flexShrink: 0, background: "#f8fafc" }}>+91</span>
                      <input
                        value={drawerForm.phone}
                        onChange={(e) => { setDupRecord(null); setDuplicateCreateConfirm(null); setDrawerErrors((prev) => ({ ...prev, phone: "" })); setDf("phone", e.target.value.replace(/\D/g, "").slice(0, 10)); }}
                        onBlur={checkDuplicate}
                        style={{ ...inp(Boolean(drawerErrors.phone)), flex: 1 }}
                        placeholder="9876543210"
                        inputMode="numeric"
                      />
                    </div>
                    {duplicateBox}
                  </PopField>
                  <PopField label="Grade Applying For">
                    <select value={drawerForm.school_class} onChange={(e) => setDf("school_class", e.target.value)} style={inp()}>
                      <option value="">Select Grade</option>
                      {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                  </PopField>
                  <PopField label="How did they hear about us?">
                    <select value={drawerForm.source} onChange={(e) => setDf("source", e.target.value)} style={inp()}>
                      <option value="">{sources.length ? "Select Source" : "No sources set up yet"}</option>
                      {sources.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                    </select>
                  </PopField>
                  <PopField label="Reference">
                    <select value={drawerForm.reference} onChange={(e) => setDf("reference", e.target.value)} style={inp()}>
                      <option value="">{references.length ? "Select Reference" : "No references set up yet"}</option>
                      {references.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                    </select>
                  </PopField>
                  <PopField label="Next Follow-up *" error={drawerErrors.next_follow_up_date}>
                    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                      <input value={drawerForm.next_follow_up_date} onChange={(e) => setDf("next_follow_up_date", e.target.value)} style={inp(Boolean(drawerErrors.next_follow_up_date))} type="date" />
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" as const }}>
                        {[{ label: "+1 day", days: 1 }, { label: "+2 days", days: 2 }, { label: "+1 week", days: 7 }].map(({ label, days }) => (
                          <button key={days} type="button" onClick={() => setDf("next_follow_up_date", toLocalISODate(new Date(Date.now() + days * 864e5)))} style={{ fontSize: 11, padding: "3px 9px", borderRadius: 6, border: "1px solid var(--line, #e5e7eb)", background: "transparent", cursor: "pointer" }}>{label}</button>
                        ))}
                      </div>
                    </div>
                  </PopField>
                  <div style={{ display: "flex", gap: 8, marginTop: 4, paddingTop: 16, borderTop: "1px solid var(--line, #e5e7eb)" }}>
                    <button type="submit" disabled={drawerSaving} style={{ ...btnPrimary, flex: 1, justifyContent: "center" }}>
                      {drawerSaving ? "Saving..." : "⚡ Add Enquiry"}
                    </button>
                    <button type="button" onClick={() => setShowAdmissionModal(false)} style={{ ...btnGhost, flex: 1, justifyContent: "center" }}>Cancel</button>
                  </div>
                </div>
              )}

              {/* Full 3-step form (when editing or quickAddMode is off) */}
              {(!quickAddMode || editing) && <>
              {admissionSection === 0 && (
                <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                  <PopField label="Parent / Guardian Full Name *" error={drawerErrors.full_name}><input value={drawerForm.full_name} onChange={(e) => setDf("full_name", e.target.value)} style={inp(Boolean(drawerErrors.full_name))} placeholder="e.g. Rahul Sharma" /></PopField>
                  <PopField label="Relationship"><select value={drawerForm.relationship} onChange={(e) => setDf("relationship", e.target.value)} style={inp()}><option value="">Select</option><option>Father</option><option>Mother</option><option>Guardian</option><option>Other</option></select></PopField>
                  <PopField label="Mobile Number *" error={drawerErrors.phone}>
                    <div style={{ display: "flex", gap: 6 }}>
                      <span style={{ width: 48, height: 36, border: "1px solid var(--line)", borderRadius: 8, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 12, fontWeight: 600, flexShrink: 0, background: "#f8fafc" }}>+91</span>
                      <input
                        value={drawerForm.phone}
                        onChange={(e) => { setDupRecord(null); setDuplicateCreateConfirm(null); setDf("phone", e.target.value.replace(/\D/g, "").slice(0, 10)); setDrawerErrors((prev) => ({ ...prev, phone: "" })); }}
                        onBlur={checkDuplicate}
                        style={{ ...inp(Boolean(drawerErrors.phone)), flex: 1 }}
                        placeholder="9876543210"
                        inputMode="numeric"
                      />
                    </div>
                    {duplicateBox}
                  </PopField>
                  <PopField label="Email" error={drawerErrors.email}><input value={drawerForm.email} onChange={(e) => setDf("email", e.target.value)} style={inp(Boolean(drawerErrors.email))} placeholder="parent@example.com" type="email" /></PopField>
                  <PopField label="Home Area / Locality"><input value={drawerForm.home_area} onChange={(e) => setDf("home_area", e.target.value)} style={inp()} placeholder="e.g. Koramangala" /></PopField>
                </div>
              )}
              {admissionSection === 1 && (
                <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                  <PopField label="Child's Full Name" error={drawerErrors.child_name}><input value={drawerForm.child_name} onChange={(e) => setDf("child_name", e.target.value)} style={inp()} placeholder="Child's full name" /></PopField>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                    <PopField label="Date of Birth"><input value={drawerForm.child_dob} onChange={(e) => setDf("child_dob", e.target.value)} style={inp()} type="date" /></PopField>
                    <PopField label="Gender"><select value={drawerForm.child_gender} onChange={(e) => setDf("child_gender", e.target.value)} style={inp()}><option value="">Select</option><option>Boy</option><option>Girl</option><option>Prefer not to say</option></select></PopField>
                  </div>
                  <PopField label="Grade Applying For"><select value={drawerForm.school_class} onChange={(e) => setDf("school_class", e.target.value)} style={inp()}><option value="">Select Grade</option>{classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></PopField>
                  <PopField label="Previous School"><input value={drawerForm.previous_school} onChange={(e) => setDf("previous_school", e.target.value)} style={inp()} placeholder="Previous school name" /></PopField>
                  <PopField label="Special Needs / Support"><textarea value={drawerForm.specific_requirements} onChange={(e) => setDf("specific_requirements", e.target.value)} style={{ ...inp(), height: 64, padding: "8px 10px", resize: "vertical" as const }} placeholder="Any special needs..." /></PopField>
                </div>
              )}
              {admissionSection === 2 && (
                <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                  <PopField label="How did you hear about us?" error={drawerErrors.source}><select value={drawerForm.source} onChange={(e) => setDf("source", e.target.value)} style={inp(Boolean(drawerErrors.source))}><option value="">Select</option>{sources.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></PopField>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                    <PopField label="Preferred Visit Date"><input value={drawerForm.preferred_visit_date} onChange={(e) => setDf("preferred_visit_date", e.target.value)} style={inp()} type="date" /></PopField>
                    <PopField label="Preferred Visit Time"><select value={drawerForm.preferred_visit_time} onChange={(e) => setDf("preferred_visit_time", e.target.value)} style={inp()}><option value="">Select</option><option>Morning 9-11 AM</option><option>Afternoon 1-3 PM</option><option>Evening 4-6 PM</option><option>Flexible</option></select></PopField>
                  </div>
                  <PopField label="Parent's Message / Notes" error={drawerErrors.description}><textarea value={drawerForm.description} onChange={(e) => setDf("description", e.target.value)} style={{ ...inp(), height: 64, padding: "8px 10px", resize: "vertical" as const }} placeholder="Any message from the parent..." /></PopField>
                  <PopField label="Internal Note" error={drawerErrors.note}><textarea value={drawerForm.note} onChange={(e) => setDf("note", e.target.value)} style={{ ...inp(), height: 56, padding: "8px 10px", resize: "vertical" as const }} placeholder="Internal notes..." /></PopField>
                  <PopField label="Assigned Counsellor *" error={drawerErrors.assigned}><input value={drawerForm.assigned} onChange={(e) => setDf("assigned", e.target.value)} style={inp(Boolean(drawerErrors.assigned))} placeholder="e.g. Mr. Sharma" /></PopField>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                    <PopField label="Query Date *" error={drawerErrors.query_date}><input value={drawerForm.query_date} onChange={editing ? (e) => setDf("query_date", e.target.value) : undefined} readOnly={!editing} style={{ ...inp(Boolean(drawerErrors.query_date)), background: !editing ? "#f8fafc" : undefined }} type="date" /></PopField>
                    <PopField label="Next Follow-up *" error={drawerErrors.next_follow_up_date}><input value={drawerForm.next_follow_up_date} onChange={(e) => setDf("next_follow_up_date", e.target.value)} style={inp(Boolean(drawerErrors.next_follow_up_date))} type="date" /></PopField>
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                    <PopField label={references.length ? "Reference *" : "Reference"} error={drawerErrors.reference}><select value={drawerForm.reference} onChange={(e) => setDf("reference", e.target.value)} style={inp(Boolean(drawerErrors.reference))}><option value="">Select</option>{references.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></PopField>
                    <PopField label="Status"><select value={drawerForm.active_status} onChange={(e) => setDf("active_status", e.target.value as "1" | "2")} style={inp()}><option value="1">Active</option><option value="2">Inactive</option></select></PopField>
                  </div>
                </div>
              )}
              <div style={{ display: "flex", gap: 8, marginTop: 20, paddingTop: 16, borderTop: "1px solid var(--line, #e5e7eb)", justifyContent: admissionSection === 0 ? "flex-end" : "space-between" }}>
                {admissionSection > 0 && <button type="button" onClick={() => setAdmissionSection((s) => s - 1)} style={btnGhost}>Back</button>}
                {admissionSection < 2 && <button type="button" onClick={() => { if (admissionSection === 0) { const errs: Record<string, string> = {}; if (!drawerForm.full_name.trim()) errs.full_name = "Name is required."; if (!/^[6-9]\d{9}$/.test(drawerForm.phone)) errs.phone = "Enter a valid 10-digit Indian mobile number."; if (Object.keys(errs).length > 0) { setDrawerErrors(errs); return; } setDrawerErrors({}); } setAdmissionSection((s) => s + 1); }} style={btnPrimary}>Next</button>}
                {admissionSection === 2 && <button type="submit" disabled={drawerSaving} style={btnPrimary}>{drawerSaving ? "Saving..." : editing ? "Update" : "Save"}</button>}
              </div>
              </>}
            </form>
          </div>
        </div>
      )}

      {/* AI TIP */}
      {aiTip && (() => {
        const tip = generateAITip(aiTip.form, sources, classes);
        return (
          <div style={{ position: "fixed", bottom: 24, right: 24, zIndex: 400, width: 320, background: "#fff", borderRadius: 14, boxShadow: "0 8px 32px rgba(0,0,0,.18)", borderLeft: "4px solid var(--primary, #4f46e5)" }}>
            <div style={{ padding: "12px 14px" }}>
              <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 6 }}>
                <span style={{ fontSize: 13, fontWeight: 700 }}>{tip.headline}</span>
                <button aria-label="Close" onClick={() => setAITip(null)} style={{ background: "none", border: "none", cursor: "pointer", fontSize: 16 }}>x</button>
              </div>
              <p style={{ margin: "0 0 8px", fontSize: 12, lineHeight: 1.5 }}>{tip.insight}</p>
              <div style={{ background: "#eff6ff", borderRadius: 8, padding: "8px 10px", fontSize: 11, lineHeight: 1.5, marginBottom: 8, whiteSpace: "pre-wrap" }}>{tip.suggestedMsg}</div>
              <button onClick={() => { setAITip(null); openWhatsApp(aiTip.inquiry, tip.suggestedMsg, "Welcome message sent"); }} style={{ width: "100%", height: 32, background: "#16a34a", border: "none", color: "#fff", borderRadius: 8, fontSize: 12, fontWeight: 700, cursor: "pointer" }}>Send WhatsApp</button>
            </div>
          </div>
        );
      })()}

      {/* BROADCAST MODAL */}
      {showBroadcastModal && (
        <div style={overlay}>
          <div style={{ position: "relative", width: "min(520px, 100%)", background: "#fff", borderRadius: 16, boxShadow: "0 20px 60px rgba(0,0,0,.3)", overflow: "hidden", maxHeight: "92vh", overflowY: "auto" }}>
            <div style={{ padding: "16px 20px", background: "linear-gradient(135deg,#4f46e5,#0ea5e9)", color: "#fff", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div><h3 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>WhatsApp Broadcast</h3><p style={{ margin: "3px 0 0", fontSize: 12, opacity: 0.9 }}>{inquiries.filter((i) => i.active_status === 1 && i.phone).length} active contacts</p></div>
              <button onClick={() => setShowBroadcastModal(false)} style={{ background: "rgba(255,255,255,.2)", border: "none", cursor: "pointer", borderRadius: 8, padding: 6, color: "#fff", display: "flex" }}><X size={18} /></button>
            </div>
            <div style={{ padding: 20 }}>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 14 }}>
                {[{ key: "followup", label: "Follow-up" }, { key: "visit", label: "Visit Invite" }, { key: "urgency", label: "Seat Urgency" }, { key: "custom", label: "Custom" }].map(t => (
                  <button key={t.key} onClick={() => setBroadcastMsg(t.key === "custom" ? "" : BROADCAST_TEMPLATES[t.key as keyof typeof BROADCAST_TEMPLATES])} style={{ padding: "4px 12px", borderRadius: 7, border: "1px solid var(--line, #e5e7eb)", background: "#f8fafc", fontSize: 12, cursor: "pointer" }}>{t.label}</button>
                ))}
              </div>
              <textarea value={broadcastMsg} onChange={e => setBroadcastMsg(e.target.value)} placeholder="Your message... use {{name}} for parent's name" style={{ width: "100%", minHeight: 120, border: "1px solid var(--line, #e5e7eb)", borderRadius: 8, padding: "10px 12px", fontSize: 13, fontFamily: "inherit", resize: "vertical" as const, boxSizing: "border-box" as const }} />
              {broadcastDone > 0 && <div style={{ padding: "8px 12px", background: "#f0fdf4", border: "1px solid #bbf7d0", borderRadius: 8, fontSize: 12, color: "#047857", margin: "8px 0" }}>Broadcast queued for {broadcastDone} contacts!</div>}
              <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
                <button disabled={!broadcastMsg.trim() || broadcastSending} onClick={async () => { const targets = inquiries.filter((i) => i.active_status === 1 && i.phone); setBroadcastSending(true); try { await apiRequestWithRefresh<unknown>("/api/v1/admissions/bulk/", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "send_whatsapp", lead_ids: targets.map(i => i.id), payload: { text: broadcastMsg } }) }); setBroadcastDone(targets.length); toast.success("Broadcast queued!"); } catch (error) { toast.error("Broadcast failed."); } finally { setBroadcastSending(false); } }} style={{ ...btnPrimary, flex: 1, justifyContent: "center" }}>{broadcastSending ? "Sending..." : `Send to All ${inquiries.filter(i => i.active_status === 1 && i.phone).length}`}</button>
                <button onClick={() => setShowBroadcastModal(false)} style={btnGhost}>Cancel</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* DOCUMENT MODAL */}
      {showDocModal && docInquiry && (
        <div style={overlay}>
          <div style={{ position: "relative", width: "min(480px, 100%)", background: "#fff", borderRadius: 16, boxShadow: "0 20px 60px rgba(0,0,0,.3)", overflow: "hidden", maxHeight: "92vh", overflowY: "auto" }}>
            <div style={{ padding: "16px 20px", background: "linear-gradient(135deg,#7c3aed,#6d28d9)", color: "#fff", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div><h3 style={{ margin: 0, fontSize: 15, fontWeight: 700 }}>Document Checklist</h3><p style={{ margin: "2px 0 0", fontSize: 12, opacity: 0.9 }}>{docInquiry.full_name}</p></div>
              <button onClick={() => setShowDocModal(false)} style={{ background: "rgba(255,255,255,.2)", border: "none", cursor: "pointer", borderRadius: 8, padding: 6, color: "#fff", display: "flex" }}><X size={18} /></button>
            </div>
            <div style={{ padding: 20 }}>
              <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 16 }}>
                {REQUIRED_DOCS.map(doc => { const status = docStatuses[doc.key] || "not_requested"; const nextStatus = status === "not_requested" ? "requested" : status === "requested" ? "received" : "not_requested"; const colors = { not_requested: { color: "#6b7280", bg: "#f9fafb", border: "#e5e7eb" }, requested: { color: "#d97706", bg: "#fef3c7", border: "#fde68a" }, received: { color: "#059669", bg: "#f0fdf4", border: "#bbf7d0" } } as const; const cfg = colors[status as keyof typeof colors] || colors.not_requested; return (<div key={doc.key} style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 10px", background: cfg.bg, borderRadius: 8, border: `1px solid ${cfg.border}` }}><span style={{ flex: 1, fontSize: 13, fontWeight: 600 }}>{doc.label}</span><span style={{ fontSize: 10, fontWeight: 700, color: cfg.color }}>{status.replace("_", " ")}</span><button onClick={() => setDocStatuses(prev => ({ ...prev, [doc.key]: nextStatus }))} style={{ fontSize: 10, padding: "3px 8px", borderRadius: 6, border: "1px solid var(--line, #e5e7eb)", background: "#fff", cursor: "pointer" }}>Next</button></div>); })}
              </div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button onClick={() => { const all: Record<string, string> = {}; REQUIRED_DOCS.forEach(d => { all[d.key] = "received"; }); setDocStatuses(all); }} style={{ ...btnGhost, flex: "1 1 auto" }}><FileCheck size={13} /> Mark All</button>
                <button onClick={() => setShowDocModal(false)} style={btnGhost}>Close</button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function PopField({ label, error, children }: { label: string; error?: string; children: React.ReactNode }) {
  return (
    <div>
      <label style={{ display: "block", fontSize: 12, fontWeight: 600, color: "var(--text,#111)", marginBottom: 4 }}>{label}</label>
      {children}
      {error && <p style={{ margin: "3px 0 0", fontSize: 11, color: "#dc2626" }}>{error}</p>}
    </div>
  );
}
