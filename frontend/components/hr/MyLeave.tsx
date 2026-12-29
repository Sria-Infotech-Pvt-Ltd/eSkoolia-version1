"use client";

/**
 * A staff member's own leave: what is left of each type, applying against it with a suggested
 * substitute, how each request is getting on, and requests of others waiting for this person's decision.
 */
import { useEffect, useMemo, useState } from "react";
import { Check, X } from "lucide-react";
import { HrBadge, HrButton, HrField, HrInput, HrSelect, HrSkeleton, HrTextarea, HrToastProvider, useHrToast } from "@/components/hr/HrUi";
import { LeaveCheckBox, leaveTypeAllowsGender, useLeaveCheck } from "@/components/hr/leaveCheck";
import {
  applyLeave, setSubstitute, substituteNote, updateLeaveStatus, useLeavesToApprove, useMyLeaveApplications, useMyLeaveBalance,
  useSubstitutes, type SubstituteOption,
} from "@/hooks/useHrApi";
import { toLocalISODate } from "@/lib/local-date";
import type { LeaveApplication } from "@/types/hr";

const card = "bg-white border border-[var(--line)] rounded-[14px] p-5 mb-5";
const heading = "m-0 mb-3 text-[15px] font-[800] text-[var(--ink)]";
const quiet = "text-[12.5px] text-[var(--muted)]";
const TONE = { pending: "amber", approved: "green", rejected: "red" } as const;

const day = (iso: string) => iso.split("-").reverse().join("/");
const dates = (a: LeaveApplication) =>
  `${day(a.from_date)}${a.to_date !== a.from_date ? ` to ${day(a.to_date)}` : ""} · ${a.duration} day${a.duration === 1 ? "" : "s"}${a.half_day_type ? " (half day)" : ""}`;

function SubstituteSelect({ options, value, onChange, disabled }: {
  options: SubstituteOption[]; value: number | null; onChange: (id: number | null) => void; disabled?: boolean;
}) {
  return (
    <HrSelect value={value ?? ""} disabled={disabled} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}>
      <option value="">No suggestion</option>
      {options.map((c) => (
        <option key={c.staff_id} value={c.staff_id} disabled={c.on_leave}>{c.name}{substituteNote(c) ? ` — ${substituteNote(c)}` : ""}</option>
      ))}
    </HrSelect>
  );
}

function Steps({ leave }: { leave: LeaveApplication }) {
  const word = { pending: "waiting", approved: "approved", rejected: "rejected", bypassed: "approved by the school admin" };
  return (
    <div className={quiet}>
      {leave.approval_steps.map((s) => (
        <div key={s.id}>
          Level {s.sequence}{s.role_label ? ` · ${s.role_label}` : ""}: {s.status === "pending" ? s.approver_name || "School admin" : s.acted_by_name || s.approver_name} — {word[s.status]}
          {s.note ? ` (“${s.note}”)` : ""}
        </div>
      ))}
      {leave.projected_l2_role_label && <div>Level 2 · {leave.projected_l2_role_label}: after level 1</div>}
    </div>
  );
}

function ToApproveRow({ leave, onDone }: { leave: LeaveApplication; onDone: () => void }) {
  const { toast } = useHrToast();
  const { data } = useSubstitutes({ request: leave.id });
  const [substitute, setChosen] = useState(leave.substitute_staff);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<"approve" | "reject" | null>(null);

  const decide = async (action: "approve" | "reject") => {
    if (action === "reject" && !note.trim()) {
      toast("Please write why, so they know", "error");
      return;
    }
    setBusy(action);
    try {
      if (action === "approve" && substitute !== leave.substitute_staff) {
        await setSubstitute(leave.id, substitute ? { substitute_staff: substitute } : { substitute_staff_name: "" });
      }
      await updateLeaveStatus(leave.id, action, note.trim());
      toast(action === "approve" ? "Approved" : "Rejected");
      onDone();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Could not save. Please try again.", "error");
      setBusy(null);
    }
  };

  return (
    <div className="border-t border-[var(--line)] py-4 first:border-t-0 first:pt-0">
      <div className="text-[13.5px]"><strong>{leave.staff_name}</strong> · {leave.leave_type_name}</div>
      <div className={quiet}>{dates(leave)}{leave.reason ? ` · ${leave.reason}` : ""}</div>
      <div className="grid gap-3 mt-3 md:grid-cols-2">
        <HrField label="Substitute">
          <SubstituteSelect options={data?.results ?? []} value={substitute} onChange={setChosen} />
        </HrField>
        <HrField label="Note">
          <HrInput value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="Needed if you reject" />
        </HrField>
      </div>
      <div className="flex gap-2 mt-3">
        <HrButton variant="green" loading={busy === "approve"} disabled={!!busy} onClick={() => void decide("approve")}><Check size={14} /> Approve</HrButton>
        <HrButton variant="red" loading={busy === "reject"} disabled={!!busy} onClick={() => void decide("reject")}><X size={14} /> Reject</HrButton>
      </div>
    </div>
  );
}

const EMPTY = { leave_type: "", from_date: "", to_date: "", reason: "", half: "" as "" | "AM" | "PM", substitute: null as number | null };

function MyLeaveContent() {
  const { toast } = useHrToast();
  const { data: balance, loading, error, refetch: refetchBalance } = useMyLeaveBalance();
  const { data: mine, refetch: refetchMine } = useMyLeaveApplications();
  const { data: waiting, refetch: refetchWaiting } = useLeavesToApprove();
  const [form, setForm] = useState(EMPTY);
  const [saving, setSaving] = useState(false);
  const set = (patch: Partial<typeof EMPTY>) => setForm((f) => ({ ...f, ...patch }));

  const types = useMemo(
    () => (balance?.leave_types ?? []).filter((t) => leaveTypeAllowsGender(t, balance?.staff_gender)),
    [balance],
  );
  const left = new Map((balance?.leave_balances ?? []).map((b) => [b.leave_type_id, b]));
  const chosen = types.find((t) => String(t.id) === form.leave_type);
  const oneDay = !!form.from_date && form.from_date === form.to_date;
  const half = chosen?.allow_half_day && oneDay ? form.half : "";
  const check = useLeaveCheck(form, half, !!chosen);
  const datesReady = !!form.from_date && !!form.to_date && form.to_date >= form.from_date;
  const { data: colleagues } = useSubstitutes(datesReady ? { from_date: form.from_date, to_date: form.to_date } : null);

  // Someone picked for other dates may be on leave on the new ones.
  useEffect(() => {
    if (form.substitute && colleagues?.results.find((c) => c.staff_id === form.substitute)?.on_leave) set({ substitute: null });
  }, [colleagues, form.substitute]);

  const send = async () => {
    const missing = !chosen ? "Pick a leave type" : !form.from_date || !form.to_date ? "Pick the dates"
      : form.to_date < form.from_date ? "The last day cannot be before the first day" : form.reason.trim().length < 3 ? "Please write a reason" : "";
    if (missing) {
      toast(missing, "error");
      return;
    }
    setSaving(true);
    try {
      await applyLeave({
        leave_type: Number(form.leave_type), from_date: form.from_date, to_date: form.to_date, half_day_type: half,
        reason: form.reason.trim(), substitute_staff: form.substitute,
      });
      toast("Request sent for approval");
      setForm(EMPTY);
      void refetchMine();
      void refetchBalance();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Could not send. Please try again.", "error");
    } finally {
      setSaving(false);
    }
  };

  if (loading && !balance) return <HrSkeleton rows={4} />;
  if (error || !balance) return <div className={card}>Could not load your leave. Please refresh the page.</div>;
  if (!balance.staff_linked) return <div className={card}>Your login is not linked to a staff record yet. Please ask the office to link it.</div>;

  const proof = chosen && (chosen.attachment_required
    || (chosen.medical_certificate_required && (!chosen.medical_certificate_after_days || (check?.days ?? 0) > chosen.medical_certificate_after_days)));

  return (
    <div>
      {!!waiting?.results.length && (
        <section className={card}>
          <h2 className={heading}>Waiting for your approval ({waiting.results.length})</h2>
          {waiting.results.map((l) => <ToApproveRow key={l.id} leave={l} onDone={() => void refetchWaiting()} />)}
        </section>
      )}

      <section className={card}>
        <h2 className={heading}>Your leave balance</h2>
        <p className={`${quiet} mt-0 mb-3`}>Pick the type you want to apply for.</p>
        <div className="grid gap-3 grid-cols-2 md:grid-cols-3 xl:grid-cols-4">
          {types.map((t) => {
            const b = left.get(t.id);
            const on = String(t.id) === form.leave_type;
            return (
              <button
                key={t.id} type="button" aria-pressed={on} onClick={() => set({ leave_type: on ? "" : String(t.id) })}
                className="text-left rounded-[12px] border p-3 cursor-pointer"
                style={{ borderColor: on ? "var(--pu)" : "var(--line)", background: on ? "var(--pu-soft)" : "var(--bg-1)" }}
              >
                <div className="text-[13px] font-[750] text-[var(--ink)]">{t.name}{t.is_paid ? "" : " (unpaid)"}</div>
                {b && b.available_days !== null
                  ? <div className={quiet}><strong className="text-[20px] text-[var(--ink)]">{b.available_days}</strong> left of {b.total_days} · {b.used_days} used</div>
                  : <div className={quiet}>No fixed number of days</div>}
              </button>
            );
          })}
        </div>
        {!types.length && <div className={quiet}>The school has not set up leave types yet.</div>}

        {chosen && (
          <div className="grid gap-4 mt-5 pt-5 border-t border-[var(--line)]">
            <div className="grid gap-4 md:grid-cols-3">
              <HrField label="First day" required>
                <HrInput type="date" value={form.from_date} onChange={(e) => set({ from_date: e.target.value, to_date: form.to_date && form.to_date >= e.target.value ? form.to_date : e.target.value })} />
              </HrField>
              <HrField label="Last day" required>
                <HrInput type="date" min={form.from_date || undefined} value={form.to_date} onChange={(e) => set({ to_date: e.target.value })} />
              </HrField>
              {chosen.allow_half_day && oneDay && (
                <HrField label="How long">
                  <HrSelect value={form.half} onChange={(e) => set({ half: e.target.value as "" | "AM" | "PM" })}>
                    <option value="">Full day</option>
                    <option value="AM">Morning only</option>
                    <option value="PM">Afternoon only</option>
                  </HrSelect>
                </HrField>
              )}
            </div>
            <HrField label="Reason" required>
              <HrTextarea value={form.reason} maxLength={500} onChange={(e) => set({ reason: e.target.value })} />
            </HrField>
            <HrField label="Suggested substitute" hint="The person who approves your leave can change this. The substitute is told once it is approved.">
              <SubstituteSelect options={colleagues?.results ?? []} value={form.substitute} disabled={!datesReady} onChange={(substitute) => set({ substitute })} />
            </HrField>
            <LeaveCheckBox result={check} />
            {proof && <div className={quiet}>{chosen.name} needs a {chosen.medical_certificate_required ? "medical certificate" : "supporting document"}. Please hand it to the office.</div>}
            <div className="flex gap-2">
              <HrButton variant="primary" loading={saving} disabled={!!check?.problem} onClick={() => void send()}>Send request</HrButton>
              <HrButton variant="ghost" onClick={() => setForm(EMPTY)}>Clear</HrButton>
            </div>
          </div>
        )}
      </section>

      <section className={card}>
        <h2 className={heading}>Your requests</h2>
        {!mine?.results.length && <div className={quiet}>No leave requested yet.</div>}
        {mine?.results.map((l) => (
          <div key={l.id} className="flex items-start justify-between gap-3 border-t border-[var(--line)] py-3 first:border-t-0">
            <div>
              <div className="text-[13.5px]">
                <strong>{l.leave_type_name}</strong> · {dates(l)}{l.from_date > toLocalISODate() && l.status === "approved" ? " · coming up" : ""}
              </div>
              {l.reason && <div className={quiet}>{l.reason}</div>}
              {l.substitute_staff_name && <div className={quiet}>Substitute: {l.substitute_staff_name}</div>}
              <Steps leave={l} />
            </div>
            <HrBadge variant={TONE[l.status]}>{l.status[0].toUpperCase() + l.status.slice(1)}</HrBadge>
          </div>
        ))}
      </section>
    </div>
  );
}

export function MyLeave() {
  return <HrToastProvider><MyLeaveContent /></HrToastProvider>;
}
