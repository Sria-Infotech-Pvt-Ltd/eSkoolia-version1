"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { BellRing, Calculator, CalendarClock, Copy, CreditCard, Eraser, Flag, History, LogOut, Phone, Receipt, type LucideIcon } from "lucide-react";
import { ConfirmationModal } from "@/components/common/ConfirmationModal";
import { Badge, ProCard, ProfilePanel } from "@/components/common/ProfilePanel";
import { usePermissions } from "@/hooks/usePermissions";
import { feesApi, type DueInteraction, type DueStudent } from "@/lib/fees-api";
import { reportCell, rupees } from "@/lib/report-cell";
import { STAGES } from "./stages";

export type PanelTab = "follow" | "settle";
type Action = "payment_plan" | "write_off" | "escalate";
type Say = { success: (text: string) => void; error: (text: string) => void };

const REASONS = ["Financial hardship", "Scholarship grant", "Management decision", "Duplicate charge", "Other"];
const PEOPLE = ["Principal", "Vice Principal", "Accountant", "Management", "Legal"];
const KINDS: Record<string, string> = { reminder: "Reminder", call: "Call", note: "Note", resolved: "Settled", sms: "SMS", email: "E-mail" };
const day = (value: string | null) => reportCell(value);
const why = (err: unknown, other: string) => (err instanceof Error && err.message ? err.message : other);

function Field({ label, wide, children }: { label: string; wide?: boolean; children: React.ReactNode }) {
  return <label className={`erp-field erp-field--wide${wide ? " due-wide" : ""}`}><span>{label}</span>{children}</label>;
}

/** Everything about one student's dues in one place: what is owed, what was agreed, and the ways to settle it. */
export function DueStudentPanel({ student, tab, mayAct, onTab, say, onRemind, onChanged, onClose }: {
  student: DueStudent;
  tab: PanelTab;
  /** False: this role may read the dues, but not note, remind or settle. */
  mayAct: boolean;
  onTab: (tab: PanelTab) => void;
  say: Say;
  onRemind: (student: DueStudent) => void;
  onChanged: () => void;
  onClose: () => void;
}) {
  const { can } = usePermissions();
  const [log, setLog] = useState<DueInteraction[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState({ text: "", amount: "", date: "" });
  const [action, setAction] = useState<Action | "">("");
  const [plan, setPlan] = useState({ first: "", firstDate: "", second: "", secondDate: "", note: "" });
  const [off, setOff] = useState({ reason: REASONS[0], by: "Principal", note: "" });
  const [up, setUp] = useState({ to: PEOPLE[0], priority: "High", note: "" });
  const [sure, setSure] = useState(false);

  const loadLog = useCallback(() => {
    feesApi.getDueInteractions(student.id).then((rows) => setLog(Array.isArray(rows) ? rows : [])).catch(() => setLog([]));
  }, [student.id]);
  useEffect(loadLog, [loadLog, student.last_reminder]);

  const run = async (work: () => Promise<unknown>, done: string, after?: () => void) => {
    setSaving(true);
    try {
      await work();
      say.success(done);
      loadLog();
      onChanged();
      after?.();
    } catch (err) {
      say.error(why(err, "It could not be saved. Please try again."));
    } finally {
      setSaving(false);
    }
  };

  const saveNote = () => run(
    () => feesApi.createDueInteraction({
      student: student.id, interaction_type: "note", note: note.text.trim(), agreed_amount: note.amount || undefined, agreed_date: note.date || undefined,
    }),
    `Follow-up saved for ${student.name}.`, () => setNote({ text: "", amount: "", date: "" }));

  const savePlan = () => {
    const second = plan.second ? `, Instalment 2 ${rupees(plan.second)} by ${day(plan.secondDate)}` : "";
    return run(
      () => feesApi.createDueInteraction({
        student: student.id, interaction_type: "note", agreed_amount: plan.first, agreed_date: plan.firstDate,
        note: `Payment plan: Instalment 1 ${rupees(plan.first)} by ${day(plan.firstDate)}${second}.${plan.note ? ` ${plan.note}` : ""}`,
      }),
      `Payment plan saved for ${student.name}.`, () => { setAction(""); onTab("follow"); });
  };

  const escalate = () => run(
    () => feesApi.createDueInteraction({
      student: student.id, interaction_type: "note", note: `Escalated to ${up.to} (${up.priority} priority).${up.note ? ` ${up.note}` : ""}`,
    }),
    `Escalated to ${up.to}.`, () => { setAction(""); onTab("follow"); });

  const writeOff = () => run(
    () => feesApi.writeOffDues(student.id, `Write off: ${off.reason}. Approved by: ${off.by}.${off.note ? ` ${off.note}` : ""}`),
    `${rupees(student.amount_due)} written off for ${student.name}.`, onClose).finally(() => setSure(false));

  const late = student.late_fee;
  const lateText = late && [
    `${student.name} (${student.admNo})`, `Fees due: ${rupees(student.amount_due)}`, `Days overdue: ${student.days_overdue}`,
    `Late-fee rule: ${late.rule}, after ${late.grace_days} free days`, `Days counted: ${late.chargeable_days}`,
    late.amount !== null && `Late fee: ${rupees(late.amount)}`, late.amount !== null && `Total: ${rupees(Number(student.amount_due) + Number(late.amount))}`,
  ].filter(Boolean).join("\n");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(lateText || "");
      say.success("Copied. You can paste it into a message.");
    } catch {
      say.error("This browser did not allow copying.");
    }
  };

  const mayWriteOff = can("fees.fees_carry_forward.add");
  const ways: { key: Action; label: string; sub: string; Icon: LucideIcon; hide?: boolean }[] = [
    { key: "payment_plan", label: "Payment plan", sub: "Instalments with agreed dates", Icon: CalendarClock },
    { key: "escalate", label: "Escalate", sub: "For the principal or a legal follow-up", Icon: Flag },
    { key: "write_off", label: "Write off", sub: "Give up the overdue amount, with a reason", Icon: Eraser, hide: !mayWriteOff },
  ];
  const planReady = Number(plan.first) > 0 && !!plan.firstDate && (!plan.second || !!plan.secondDate);

  const footer = !mayAct ? undefined : tab === "follow" ? (
    <>
      <button type="button" className="erp-btn" onClick={() => onTab("settle")}>Settle the dues</button>
      <button type="button" className="erp-btn erp-btn--primary" disabled={saving || !note.text.trim()} onClick={() => void saveNote()}>{saving ? "Saving…" : "Save follow-up"}</button>
    </>
  ) : action ? (
    <>
      <button type="button" className="erp-btn" onClick={() => setAction("")} disabled={saving}>Back</button>
      {action === "payment_plan" && <button type="button" className="erp-btn erp-btn--primary" disabled={saving || !planReady} onClick={() => void savePlan()}>Save the plan</button>}
      {action === "escalate" && <button type="button" className="erp-btn erp-btn--primary" disabled={saving} onClick={() => void escalate()}>Escalate</button>}
      {action === "write_off" && <button type="button" className="erp-btn erp-btn--danger" disabled={saving || !off.by.trim()} onClick={() => setSure(true)}>Write off {rupees(student.amount_due)}</button>}
    </>
  ) : undefined;

  return (
    <>
      <ProfilePanel<PanelTab>
        label={`Dues of ${student.name}`} name={student.name} badge={<Badge tone={STAGES[student.tier].tone}>{STAGES[student.tier].label}</Badge>}
        sub={`${student.admNo} · ${[student.cls, student.section].filter(Boolean).join(" ")} · ${rupees(student.amount_due)} due, ${student.days_overdue} days late`}
        tabs={mayAct ? [["follow", "Follow-up"], ["settle", "Settle"]] : []} tab={tab} onTab={(next) => { setAction(""); onTab(next); }} footer={footer} onClose={onClose}
      >
        {tab === "follow" ? (
          <>
            <div className="due-contact">
              <span><strong>{student.guardian || "No guardian saved"}</strong>{!student.has_login && <small>No parent login: call instead of sending a reminder</small>}</span>
              {student.phone && <a className="erp-btn" href={`tel:${student.phone.replace(/[^\d+]/g, "")}`}><Phone size={13} aria-hidden /> {student.phone}</a>}
            </div>

            <ProCard title="Fees past their date" icon={Receipt}>
              <ul className="due-fees">
                {student.fees.map((fee) => (
                  <li key={fee.id}>
                    <span><strong>{fee.name}</strong><small>Due {day(fee.due_date)}, {fee.days_overdue} days ago{Number(fee.paid) > 0 ? ` · ${rupees(fee.paid)} paid` : ""}</small></span>
                    <b>{rupees(fee.amount)}</b>
                  </li>
                ))}
              </ul>
            </ProCard>

            {late && (
              <ProCard title="Late fee by the school's rule" icon={Calculator}>
                <div className="due-late">
                  <p>
                    {late.rule}, after {late.grace_days} free days{late.cap ? `, at most ${rupees(late.cap)}` : ""}.
                    {" "}{late.chargeable_days ? `${late.chargeable_days} days count` : "No day counts yet"}
                    {late.amount !== null && <>: <strong>{rupees(late.amount)}</strong>, together <strong>{rupees(Number(student.amount_due) + Number(late.amount))}</strong></>}.
                  </p>
                  <button type="button" className="erp-btn" onClick={() => void copy()}><Copy size={13} aria-hidden /> Copy breakdown</button>
                </div>
              </ProCard>
            )}

            {mayAct && (
              <ProCard title="Add note or log a call" icon={Phone}>
                <div className="due-form">
                  <Field label="Note" wide>
                    <textarea value={note.text} onChange={(e) => setNote({ ...note, text: e.target.value })} placeholder="e.g. Spoke to parent. Expected payment by end of month." />
                  </Field>
                  <Field label="Agreed amount"><input type="number" min="0" value={note.amount} placeholder="0" onChange={(e) => setNote({ ...note, amount: e.target.value })} /></Field>
                  <Field label="Agreed date"><input type="date" value={note.date} onChange={(e) => setNote({ ...note, date: e.target.value })} /></Field>
                </div>
              </ProCard>
            )}

            <ProCard title="What happened so far" icon={History}>
              {log === null ? <p className="pro-note">Loading…</p> : log.length === 0 ? <p className="pro-note">No reminder and no call yet.</p> : (
                <ol className="due-log">
                  {log.map((one) => (
                    <li key={one.id}>
                      <strong>{one.note}</strong>
                      {one.agreed_date && <em>Promised{one.agreed_amount ? ` ${rupees(one.agreed_amount)}` : ""} by {day(one.agreed_date)}</em>}
                      <small>{KINDS[one.interaction_type] ?? "Note"} · {day(one.created_at)}{one.created_by_name ? ` · ${one.created_by_name}` : ""}</small>
                    </li>
                  ))}
                </ol>
              )}
            </ProCard>
          </>
        ) : !action ? (
          <div className="due-ways">
            {can("fees.fees_collection") && (
              <Link href={`/fees/collection?student=${student.id}`} className="due-way due-way--main">
                <CreditCard size={18} aria-hidden /><span><strong>Collect now</strong><small>Open the collection desk with this student</small></span>
              </Link>
            )}
            <button type="button" className="due-way" disabled={!student.has_login} onClick={() => onRemind(student)}>
              <BellRing size={18} aria-hidden /><span><strong>Send final reminder</strong><small>{student.has_login ? "To the parents, by bell and e-mail" : "The parents have no login"}</small></span>
            </button>
            {ways.filter((way) => !way.hide).map(({ key, label, sub, Icon }) => (
              <button key={key} type="button" className="due-way" onClick={() => setAction(key)}>
                <Icon size={18} aria-hidden /><span><strong>{label}</strong><small>{sub}</small></span>
              </button>
            ))}
            {can("student_info.student_list") && (
              <Link href={`/students/leaving?students=${student.id}`} className="due-way">
                <LogOut size={18} aria-hidden /><span><strong>Student is leaving</strong><small>Start the clearance: fees, library, transport and certificate</small></span>
              </Link>
            )}
          </div>
        ) : (
          <div className="due-form due-form--page">
            <h3>{ways.find((way) => way.key === action)?.label}</h3>
            {action === "payment_plan" && (
              <>
                <Field label="Instalment 1"><input type="number" min="0" placeholder="Amount" value={plan.first} onChange={(e) => setPlan({ ...plan, first: e.target.value })} /></Field>
                <Field label="Due date"><input type="date" value={plan.firstDate} onChange={(e) => setPlan({ ...plan, firstDate: e.target.value })} /></Field>
                <Field label="Instalment 2"><input type="number" min="0" placeholder="Amount" value={plan.second} onChange={(e) => setPlan({ ...plan, second: e.target.value })} /></Field>
                <Field label="Due date"><input type="date" value={plan.secondDate} onChange={(e) => setPlan({ ...plan, secondDate: e.target.value })} /></Field>
                <Field label="Agreement note" wide><textarea value={plan.note} onChange={(e) => setPlan({ ...plan, note: e.target.value })} placeholder="e.g. Parent confirmed by phone" /></Field>
              </>
            )}
            {action === "write_off" && (
              <>
                <Field label="Reason for write-off"><select value={off.reason} onChange={(e) => setOff({ ...off, reason: e.target.value })}>{REASONS.map((one) => <option key={one}>{one}</option>)}</select></Field>
                <Field label="Approved by"><input value={off.by} placeholder="Principal" onChange={(e) => setOff({ ...off, by: e.target.value })} /></Field>
                <Field label="Note" wide><textarea value={off.note} onChange={(e) => setOff({ ...off, note: e.target.value })} placeholder="Anything the auditor should know" /></Field>
              </>
            )}
            {action === "escalate" && (
              <>
                <Field label="Escalate to"><select value={up.to} onChange={(e) => setUp({ ...up, to: e.target.value })}>{PEOPLE.map((one) => <option key={one}>{one}</option>)}</select></Field>
                <Field label="Priority"><select value={up.priority} onChange={(e) => setUp({ ...up, priority: e.target.value })}>{["High", "Medium", "Low"].map((one) => <option key={one}>{one}</option>)}</select></Field>
                <Field label="Notes" wide><textarea value={up.note} onChange={(e) => setUp({ ...up, note: e.target.value })} placeholder="What the reader needs to know" /></Field>
              </>
            )}
          </div>
        )}
      </ProfilePanel>
      <ConfirmationModal
        isOpen={sure} title={`Write off ${rupees(student.amount_due)}?`} isConfirming={saving} confirmLabel="Write off" loadingLabel="Writing off…"
        message={`The overdue fees of ${student.name} are taken off and can no longer be collected.`}
        onCancel={() => setSure(false)} onConfirm={() => void writeOff()}
      />
    </>
  );
}
