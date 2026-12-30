"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowRight, BellRing, ChevronDown, PhoneCall, Search, X } from "lucide-react";
import { ConfirmationModal } from "@/components/common/ConfirmationModal";
import { ErpPage, ErpStat } from "@/components/common/ErpPage";
import { ToastContainer, useToast } from "@/components/common/Toast";
import { ExportMenu } from "@/components/reports/ExportMenu";
import { saveReport, type ReportFile } from "@/components/reports/reportFiles";
import { usePermissions } from "@/hooks/usePermissions";
import { feesApi, type DuesClassGroup, type DueStudent } from "@/lib/fees-api";
import { reportCell, rupees } from "@/lib/report-cell";
import { DueStudentPanel, type PanelTab } from "./dues/DueStudentPanel";
import { STAGES, type Tier } from "./dues/stages";

type Summary = { total_overdue_amount: string; students_with_dues: number; avg_days_overdue: number; pct_collected: number };
type Question = { students: DueStudent[]; about: string; final?: boolean };

const TABS: { key: Tier | 0; label: string }[] = [
  { key: 0, label: "Everyone" }, ...([1, 2, 3] as const).map((key) => ({ key, label: STAGES[key].days })),
];
const MESSAGE = "Fee payment reminder from school administration.";
const FINAL = "Final reminder: please clear the outstanding fee immediately.";
const few = (n: number, word: string) => `${n.toLocaleString("en-IN")} ${word}${n === 1 ? "" : "s"}`;

/** Who still owes fees, who was told, what they promised, and every way to settle it. */
export default function FeesDuesRemindersPanel() {
  const { can } = usePermissions();
  const mayAct = can("fees.fees_due.add");
  const { toasts, removeToast, success, error: sayError } = useToast();
  const [groups, setGroups] = useState<DuesClassGroup[] | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [failed, setFailed] = useState("");
  const [tier, setTier] = useState<Tier | 0>(0);
  const [classId, setClassId] = useState("");
  const [search, setSearch] = useState("");
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [open, setOpen] = useState<{ id: string; tab: PanelTab } | null>(null);
  const [question, setQuestion] = useState<Question | null>(null);
  const [sending, setSending] = useState(false);
  const [saving, setSaving] = useState(false);
  const [missed, setMissed] = useState<{ id: string; name: string; phone: string }[]>([]);

  const load = useCallback(async () => {
    try {
      const [rows, figures] = await Promise.all([feesApi.getDuesByClass(), feesApi.getDuesSummary()]);
      setGroups(rows);
      setSummary(figures);
      setFailed("");
    } catch (err) {
      setFailed(err instanceof Error ? err.message : "The dues could not be loaded.");
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const keyOf = (group: DuesClassGroup) => String(group.id ?? "none");
  // The class and the search first: the tabs then count what each of them would show.
  const found = useMemo(() => {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean);
    return (groups ?? []).filter((group) => !classId || keyOf(group) === classId).map((group) => ({
      ...group,
      students: group.students.filter((one) => {
        const text = `${one.name} ${one.admNo} ${one.guardian} ${one.phone}`.toLowerCase();
        return words.every((word) => text.includes(word));
      }),
    }));
  }, [groups, classId, search]);
  const counts = useMemo(() => {
    const all = found.flatMap((group) => group.students);
    return Object.fromEntries(TABS.map(({ key }) => [key, key ? all.filter((one) => one.tier === key).length : all.length]));
  }, [found]);
  const shown = useMemo(
    () => found.map((group) => ({ ...group, students: tier ? group.students.filter((one) => one.tier === tier) : group.students })).filter((group) => group.students.length),
    [found, tier],
  );
  const everyone = useMemo(() => (groups ?? []).flatMap((group) => group.students), [groups]);
  const student = open ? everyone.find((one) => one.id === open.id) ?? null : null;
  // Only what is on screen can be reminded: a tick hidden by a filter does not count.
  const chosen = shown.flatMap((group) => group.students).filter((one) => picked.has(one.id));

  const tick = (students: DueStudent[], on: boolean) => setPicked((was) => {
    const next = new Set(was);
    for (const one of students) if (on) next.add(one.id); else next.delete(one.id);
    return next;
  });
  const fold = (key: string) => setClosed((was) => {
    const next = new Set(was);
    if (!next.delete(key)) next.add(key);
    return next;
  });

  const send = async () => {
    if (!question) return;
    setSending(true);
    try {
      const reply = await feesApi.sendDueReminders(question.students.map((one) => one.id), question.final ? FINAL : MESSAGE);
      if (reply.sent) success(`Reminder sent to the parents of ${few(reply.sent, "student")}.`);
      setMissed(reply.not_reached);
      setPicked(new Set());
      await load();
    } catch (err) {
      sayError(err instanceof Error ? err.message : "The reminders could not be sent.");
    } finally {
      setSending(false);
      setQuestion(null);
    }
  };

  const save = async (file: ReportFile) => {
    setSaving(true);
    try {
      const params = new URLSearchParams({ group: "student" });
      if (tier) params.set("tier", String(tier));
      if (classId && classId !== "none") params.set("class_id", classId);
      if (search.trim()) params.set("keyword", search.trim());
      await saveReport(`/api/v1/reports/accounts/fees-due/?${params}`, file, "fees-due");
    } catch (err) {
      sayError(err instanceof Error ? err.message : "The list could not be saved.");
    } finally {
      setSaving(false);
    }
  };

  const reachable = question?.students.filter((one) => one.has_login).length ?? 0;
  const narrowed = !!(classId || search.trim() || tier);

  return (
    <ErpPage
      title="Dues &" accent="Reminders" sub="Who still owes fees, who was reminded and what they promised."
      actions={
        <>
          <Link href="/reports/accounts/fees-due" className="erp-btn">Fees due report <ArrowRight size={13} aria-hidden /></Link>
          <ExportMenu busy={saving} disabled={!shown.length} onPick={(file) => void save(file)} />
        </>
      }
    >
      <div className="erp-stats rep-cards">
        <ErpStat label="Total overdue" value={summary ? rupees(Math.round(Number(summary.total_overdue_amount))) : "–"} hint="Past its due date" />
        <ErpStat label="Students with dues" value={summary?.students_with_dues ?? "–"} hint={summary ? `Late by ${few(summary.avg_days_overdue, "day")} on average` : ""} />
        <ErpStat label="Over 30 days" value={groups ? everyone.filter((one) => one.tier === 3).length : "–"} hint="Call these parents first" attention={everyone.some((one) => one.tier === 3)} />
        <ErpStat label="Collected" value={summary ? `${summary.pct_collected}%` : "–"} hint="Of the fees that were due" />
      </div>

      {missed.length > 0 && (
        <section className="erp-panel erp-panel--pad due-missed" role="status">
          <header><strong>{few(missed.length, "parent")} could not be reminded: they have no login. Please call them.</strong>
            <button type="button" className="erp-btn erp-btn--ghost" onClick={() => setMissed([])}><X size={13} aria-hidden /> Close</button></header>
          <ul>{missed.map((one) => <li key={one.id}>{one.name}{one.phone ? <a href={`tel:${one.phone.replace(/[^\d+]/g, "")}`}>{one.phone}</a> : <span>No phone saved</span>}</li>)}</ul>
        </section>
      )}

      <section className="erp-panel rep-list">
        <header className="rep-list__head due-head">
          <div className="erp-tabs rep-groups" role="group" aria-label="How late">
            {TABS.map(({ key, label }) => (
              <button key={key} type="button" className="erp-tab" aria-pressed={tier === key} onClick={() => setTier(key)}>{label} <span className="erp-tab__count">{counts[key]}</span></button>
            ))}
          </div>
          <label className="erp-field__box due-search">
            <Search size={14} aria-hidden />
            <input type="search" value={search} placeholder="Name, admission no or phone" aria-label="Search" onChange={(event) => setSearch(event.target.value)} />
          </label>
          <span className="erp-field due-class">
            <select value={classId} aria-label="Class" onChange={(event) => setClassId(event.target.value)} data-on={classId || undefined}>
              <option value="">All classes</option>
              {(groups ?? []).map((group) => <option key={keyOf(group)} value={keyOf(group)}>{group.cls}</option>)}
            </select>
          </span>
          {mayAct && (
            <button type="button" className="erp-btn erp-btn--primary" disabled={!chosen.length} onClick={() => setQuestion({ students: chosen, about: few(chosen.length, "chosen student") })}>
              <BellRing size={13} aria-hidden /> Remind selected{chosen.length ? ` (${chosen.length})` : ""}
            </button>
          )}
        </header>

        {shown.length > 0 ? (
          <div className="rep-scroll" tabIndex={0} role="region" aria-label="Students with dues">
            <table className="erp-table due-table">
              <thead>
                <tr>
                  <th scope="col" className="due-tick">
                    <input
                      type="checkbox" aria-label="Choose everyone on screen" checked={chosen.length === shown.reduce((sum, group) => sum + group.students.length, 0)}
                      onChange={(event) => tick(shown.flatMap((group) => group.students), event.target.checked)}
                    />
                  </th>
                  <th scope="col">Student</th><th scope="col">Guardian</th><th scope="col" className="is-number">Amount due</th>
                  <th scope="col" className="is-number">Days late</th><th scope="col">Last reminder</th><th scope="col">Last contact</th><th scope="col">Stage</th><th scope="col"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              {shown.map((group) => {
                const key = keyOf(group);
                const folded = closed.has(key);
                const money = group.students.reduce((sum, one) => sum + Number(one.amount_due), 0);
                return (
                  <tbody key={key}>
                    <tr className="due-group">
                      <td className="due-tick">
                        <input type="checkbox" aria-label={`Choose ${group.cls}`} checked={group.students.every((one) => picked.has(one.id))} onChange={(event) => tick(group.students, event.target.checked)} />
                      </td>
                      <th scope="rowgroup" colSpan={2}>
                        <button type="button" aria-expanded={!folded} onClick={() => fold(key)}>
                          <ChevronDown size={15} aria-hidden /> {group.cls}
                          <small>{group.students.length} of {few(group.total_students, "student")}</small>
                        </button>
                      </th>
                      <td className="is-number"><strong>{rupees(money)}</strong></td>
                      <td colSpan={5} className="due-actions">
                        {mayAct && <button type="button" className="erp-btn erp-btn--ghost" onClick={() => setQuestion({ students: group.students, about: `all ${few(group.students.length, "student")} shown in ${group.cls}` })}>Remind class</button>}
                      </td>
                    </tr>
                    {!folded && group.students.map((one) => (
                      <tr key={one.id} data-picked={picked.has(one.id) || undefined}>
                        <td className="due-tick"><input type="checkbox" aria-label={`Choose ${one.name}`} checked={picked.has(one.id)} onChange={(event) => tick([one], event.target.checked)} /></td>
                        <td>
                          <button type="button" className="due-name" onClick={() => setOpen({ id: one.id, tab: "follow" })}><strong>{one.name}</strong></button>
                          <small>{one.admNo}{one.section ? ` · Section ${one.section}` : ""}</small>
                        </td>
                        <td>{one.guardian || "-"}<small>{one.phone || "No phone saved"}</small></td>
                        <td className="is-number"><strong>{rupees(one.amount_due)}</strong><small>{few(one.fees.length, "fee")}</small></td>
                        <td className="is-number"><span className={one.tier === 3 ? "rep-late rep-late--bad" : one.tier === 2 ? "rep-late" : undefined}>{one.days_overdue}</span></td>
                        <td>{one.last_reminder ? reportCell(one.last_reminder) : <span className="due-none">Not yet</span>}</td>
                        <td className="due-last" title={one.last_note || undefined}>
                          {one.agreed_date ? <>Promised by {reportCell(one.agreed_date)}{one.agreed_amount && <small>{rupees(one.agreed_amount)}</small>}</>
                            : one.last_contact ? <>{reportCell(one.last_contact)}<small>{one.last_note}</small></> : <span className="due-none">None</span>}
                        </td>
                        <td><span className={`erp-badge erp-badge--${STAGES[one.tier].tone}`}>{STAGES[one.tier].label}</span></td>
                        <td className="due-actions">
                          {mayAct && (
                            <>
                              <button type="button" className="erp-btn" onClick={() => setOpen({ id: one.id, tab: "follow" })}><PhoneCall size={12} aria-hidden /> Log call</button>
                              <button type="button" className="erp-btn erp-btn--soft" onClick={() => setOpen({ id: one.id, tab: "settle" })}>Settle</button>
                            </>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                );
              })}
            </table>
          </div>
        ) : (
          <div className="rep-empty" role="status">
            {failed ? <><strong>The dues could not be loaded</strong><span>{failed}</span><button type="button" className="erp-btn" onClick={() => void load()}>Try again</button></>
              : groups === null ? <span className="rep-wait" aria-label="Loading"><i /><i /><i /><i /><i /></span>
              : narrowed ? <><strong>No student matches</strong><button type="button" className="erp-btn" onClick={() => { setTier(0); setClassId(""); setSearch(""); }}>Show everyone</button></>
              : <><strong>No fee is overdue</strong><span>Everyone has paid what was due by today.</span></>}
          </div>
        )}
      </section>

      {student && open && (
        <DueStudentPanel
          key={student.id} student={student} tab={open.tab} mayAct={mayAct} onTab={(tab) => setOpen({ id: student.id, tab })} say={{ success, error: sayError }}
          onRemind={(one) => setQuestion({ students: [one], about: one.name, final: true })} onChanged={() => void load()} onClose={() => setOpen(null)}
        />
      )}
      <ConfirmationModal
        isOpen={!!question} variant="primary" title={question?.final ? "Send a final reminder?" : "Send a fee reminder?"} isConfirming={sending} loadingLabel="Sending…"
        confirmLabel={reachable ? "Send reminder" : "OK"} hideCancel={!reachable}
        message={reachable
          ? `The parents of ${question?.about ?? ""} get a message by bell and e-mail.`
          : `No parent of ${question?.about ?? ""} has a login, so a reminder cannot reach them. Please call them.`}
        details={reachable && question && reachable < question.students.length ? `${few(question.students.length - reachable, "parent")} without a login will be listed for a call.` : undefined}
        onCancel={() => setQuestion(null)} onConfirm={() => (reachable ? void send() : setQuestion(null))}
      />
      <ToastContainer toasts={toasts} onRemove={removeToast} />
    </ErpPage>
  );
}
