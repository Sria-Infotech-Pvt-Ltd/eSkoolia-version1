"use client";

import { useState } from "react";
import { CheckCircle2, ChevronDown, Loader2 } from "lucide-react";

/** The leave type settings staff requests are checked against (see apps/hr/leave_rules.py). */
export interface LeaveTypeRules {
  name: string;
  max_days_per_year: number;
  is_paid: boolean;
  is_active: boolean;
  can_carry_forward: boolean;
  max_carry_forward_days: number;
  carry_forward_type: "limited" | "unlimited";
  carry_forward_expiry_days: number;
  policy_note: string;
  applicable_departments: string[];
  applicable_designations: string[];
  applicable_employment_types: string[];
  applicable_gender: "all" | "male" | "female";
  minimum_service_period: number;
  attachment_required: boolean;
  medical_certificate_required: boolean;
  medical_certificate_after_days: number;
  minimum_notice_period: number;
  minimum_leave_duration: number;
  maximum_leave_duration: number;
  maximum_consecutive_days: number;
  allow_half_day: boolean;
  allow_backdated_leave: boolean;
  maximum_backdated_days: number;
  allow_future_leave: boolean;
  maximum_future_days: number;
  sandwich_leave_enabled: boolean;
  count_holidays_as_leave: boolean;
  count_weekoffs_as_leave: boolean;
  allow_negative_balance: boolean;
  convert_to_lop: boolean;
  allow_notice_period_leave: boolean;
  allow_leave_combination: boolean;
}

export interface LookupItem { id: number; name: string }

/** Ready to save as they are; most schools only need a name and a number of days. */
export const LEAVE_TYPE_DEFAULTS: LeaveTypeRules = {
  name: "", max_days_per_year: 12, is_paid: true, is_active: true,
  can_carry_forward: false, max_carry_forward_days: 0, carry_forward_type: "limited", carry_forward_expiry_days: 0,
  policy_note: "",
  applicable_departments: [], applicable_designations: [], applicable_employment_types: [],
  applicable_gender: "all", minimum_service_period: 0,
  attachment_required: false, medical_certificate_required: false, medical_certificate_after_days: 0,
  minimum_notice_period: 0, minimum_leave_duration: 0, maximum_leave_duration: 0, maximum_consecutive_days: 0,
  allow_half_day: true, allow_backdated_leave: false, maximum_backdated_days: 0,
  allow_future_leave: true, maximum_future_days: 0,
  sandwich_leave_enabled: false, count_holidays_as_leave: false, count_weekoffs_as_leave: false,
  allow_negative_balance: false, convert_to_lop: true,
  allow_notice_period_leave: true, allow_leave_combination: true,
};

export const EMPLOYMENT_TYPES = [
  { id: "permanent", name: "Permanent" },
  { id: "contract", name: "Contract" },
];

const inputStyle = { border: "1px solid var(--bd-2)", borderRadius: 10, padding: "9px 11px", fontSize: 14, background: "var(--bg-1)", color: "var(--ink-1)", width: "100%" } as const;

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 13, fontWeight: 600, color: "var(--ink-1)" }}>
      {label}
      {children}
      {hint && <span style={{ fontSize: 12, fontWeight: 400, color: "var(--ink-3)", lineHeight: 1.45 }}>{hint}</span>}
    </label>
  );
}

function Tick({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label style={{ display: "flex", gap: 10, cursor: "pointer", background: "var(--bg-2)", borderRadius: 10, padding: "11px 13px" }}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} style={{ width: 16, height: 16, marginTop: 1, accentColor: "var(--pu)", flexShrink: 0 }} />
      <span>
        <span style={{ display: "block", fontSize: 13, fontWeight: 600, color: "var(--ink-1)" }}>{label}</span>
        {hint && <span style={{ display: "block", fontSize: 12, color: "var(--ink-3)", marginTop: 2, lineHeight: 1.45 }}>{hint}</span>}
      </span>
    </label>
  );
}

function Section({ title, summary, open, onToggle, children }: { title: string; summary: string; open: boolean; onToggle: () => void; children: React.ReactNode }) {
  return (
    <div style={{ border: "1px solid var(--bd)", borderRadius: 12 }}>
      <button type="button" onClick={onToggle} aria-expanded={open} style={{ display: "flex", alignItems: "center", gap: 12, width: "100%", padding: "13px 16px", background: "none", border: "none", cursor: "pointer", textAlign: "left" }}>
        <span style={{ flex: 1 }}>
          <span style={{ display: "block", fontSize: 13.5, fontWeight: 700, color: "var(--ink-1)" }}>{title}</span>
          <span style={{ display: "block", fontSize: 12, color: "var(--ink-2)", marginTop: 2 }}>{summary}</span>
        </span>
        <ChevronDown size={17} style={{ color: "var(--ink-3)", transform: open ? "rotate(180deg)" : "none", transition: "transform .15s" }} />
      </button>
      {open && <div style={{ padding: "4px 16px 16px", display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 14, alignItems: "start" }}>{children}</div>}
    </div>
  );
}

const days = (n: number) => `${n} day${n === 1 ? "" : "s"}`;

/** One line per topic, in the words used on the form. Shared with the list of leave types. */
export function describeRules(r: LeaveTypeRules, departments: LookupItem[], designations: LookupItem[]) {
  const names = (ids: string[], from: Array<{ id: number | string; name: string }>) =>
    ids.map((id) => from.find((x) => String(x.id) === String(id))?.name).filter((n): n is string => !!n);
  const who = [
    r.applicable_gender === "male" ? "Men only" : r.applicable_gender === "female" ? "Women only" : "",
    ...names(r.applicable_departments, departments),
    ...names(r.applicable_designations, designations),
    ...names(r.applicable_employment_types, EMPLOYMENT_TYPES),
    r.minimum_service_period ? `after ${r.minimum_service_period} months of service` : "",
    r.allow_notice_period_leave ? "" : "not in notice period",
  ].filter(Boolean).join(", ");
  const when = [
    r.minimum_notice_period ? `${days(r.minimum_notice_period)} notice` : "",
    r.allow_backdated_leave ? `late by up to ${r.maximum_backdated_days ? days(r.maximum_backdated_days) : "any number of days"}` : "not after it is taken",
    !r.allow_future_leave ? "not in advance" : r.maximum_future_days ? `up to ${days(r.maximum_future_days)} ahead` : "",
  ].filter(Boolean).join(", ");
  const length = [
    r.minimum_leave_duration ? `at least ${days(r.minimum_leave_duration)}` : "",
    r.maximum_leave_duration ? `at most ${days(r.maximum_leave_duration)} a request` : "",
    r.maximum_consecutive_days ? `at most ${days(r.maximum_consecutive_days)} in a row` : "",
    r.allow_leave_combination ? "" : "not joined with other leave",
  ].filter(Boolean).join(", ");
  return {
    carry: !r.can_carry_forward ? "Unused days lapse"
      : `${r.carry_forward_type === "limited" && r.max_carry_forward_days ? `Up to ${days(r.max_carry_forward_days)}` : "All unused days"} move to next year`,
    who: who || "All staff",
    when: when.charAt(0).toUpperCase() + when.slice(1),
    length: length ? length.charAt(0).toUpperCase() + length.slice(1) : "Any length",
    offs: r.count_holidays_as_leave && r.count_weekoffs_as_leave ? "Holidays and weekly offs count as leave"
      : r.count_holidays_as_leave ? "Holidays count as leave, weekly offs do not"
      : r.count_weekoffs_as_leave ? "Weekly offs count as leave, holidays do not"
      : r.sandwich_leave_enabled ? "Days off count only when leave is on both sides" : "Holidays and weekly offs are not counted",
    empty: r.allow_negative_balance ? "Allowed, balance goes below zero" : r.convert_to_lop ? "Allowed as unpaid days" : "Request is stopped",
    proof: r.medical_certificate_required
      ? r.medical_certificate_after_days ? `Medical certificate if longer than ${days(r.medical_certificate_after_days)}` : "Medical certificate always"
      : r.attachment_required ? "A supporting document" : "No document needed",
  };
}

export function LeaveTypeForm({ draft, setDraft, isEditing, saving, departments, designations, onCancel, onSubmit }: {
  draft: LeaveTypeRules;
  setDraft: React.Dispatch<React.SetStateAction<LeaveTypeRules>>;
  isEditing: boolean;
  saving: boolean;
  departments: LookupItem[];
  designations: LookupItem[];
  onCancel: () => void;
  onSubmit: () => void;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const change = (values: Partial<LeaveTypeRules>) => setDraft((d) => ({ ...d, ...values }));
  const toggle = (key: string) => () => setOpen((o) => (o === key ? null : key));
  const text = describeRules(draft, departments, designations);

  const number = (key: keyof LeaveTypeRules, label: string, hint?: string) => (
    <Field label={label} hint={hint}>
      <input type="number" min={0} max={366} value={draft[key] as number} style={inputStyle}
        onChange={(e) => change({ [key]: Math.max(0, Math.floor(Number(e.target.value) || 0)) } as Partial<LeaveTypeRules>)} />
    </Field>
  );

  const pick = (key: "applicable_departments" | "applicable_designations" | "applicable_employment_types", label: string, options: Array<{ id: number | string; name: string }>) => (
    <div style={{ gridColumn: "1 / -1" }}>
      <span style={{ fontSize: 13, fontWeight: 600, color: "var(--ink-1)" }}>{label}</span>
      <span style={{ fontSize: 12, color: "var(--ink-3)" }}> Leave all unselected for everyone.</span>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 8 }}>
        {options.map((o) => {
          const id = String(o.id);
          const on = draft[key].map(String).includes(id);
          return (
            <button key={id} type="button" aria-pressed={on}
              onClick={() => change({ [key]: on ? draft[key].filter((v) => String(v) !== id) : [...draft[key], id] })}
              style={{ fontSize: 12.5, fontWeight: 600, cursor: "pointer", color: on ? "#fff" : "var(--ink-2)", background: on ? "var(--pu)" : "var(--bg-2)", border: `1px solid ${on ? "var(--pu)" : "var(--bd-2)"}`, borderRadius: 999, padding: "7px 13px" }}>
              {o.name}
            </button>
          );
        })}
        {options.length === 0 && <span style={{ fontSize: 12.5, color: "var(--ink-3)" }}>None set up in HR yet.</span>}
      </div>
    </div>
  );

  const problem = !draft.name.trim() ? "Give the leave type a name."
    : draft.can_carry_forward && draft.carry_forward_type === "limited" && !draft.max_carry_forward_days ? "Enter how many days can move to next year."
    : draft.maximum_leave_duration && draft.minimum_leave_duration > draft.maximum_leave_duration ? "The shortest request is longer than the longest one."
    : "";

  return (
    <form onSubmit={(e) => { e.preventDefault(); if (!problem && !saving) onSubmit(); }}
      style={{ marginTop: 20, border: "1px solid var(--bd)", borderRadius: 14, padding: "22px 24px", background: "var(--bg-1)" }}>
      <h2 style={{ margin: 0, fontSize: 18, fontWeight: 700, color: "var(--ink-1)" }}>{isEditing ? `Edit ${draft.name || "leave type"}` : "New leave type"}</h2>
      <p style={{ margin: "5px 0 18px", fontSize: 13, color: "var(--ink-2)" }}>Fill in the basics and save. The rules below already have sensible answers; open one only to change it.</p>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 14, alignItems: "start" }}>
        <Field label="Name">
          <input value={draft.name} onChange={(e) => change({ name: e.target.value })} maxLength={80} placeholder="Casual Leave" style={inputStyle} autoFocus />
        </Field>
        {number("max_days_per_year", "Days a year", "0 means no yearly limit. Numbers for each role are set in HR > Leave > Configure Policy.")}
        <Tick label="Paid leave" checked={draft.is_paid} onChange={(v) => change({ is_paid: v })} />
        <Tick label="Half days allowed" hint="A half day takes 0.5 from the balance." checked={draft.allow_half_day} onChange={(v) => change({ allow_half_day: v })} />
        <Tick label="Unused days move to next year" hint="You move them once a year with the button at the bottom of this page." checked={draft.can_carry_forward} onChange={(v) => change({ can_carry_forward: v })} />
        <Tick label="In use" hint="Staff can only choose leave types that are in use." checked={draft.is_active} onChange={(v) => change({ is_active: v })} />
        {draft.can_carry_forward && (
          <>
            <Field label="How many can move">
              <select value={draft.carry_forward_type} onChange={(e) => change({ carry_forward_type: e.target.value as LeaveTypeRules["carry_forward_type"] })} style={inputStyle}>
                <option value="limited">Up to a limit</option>
                <option value="unlimited">All unused days</option>
              </select>
            </Field>
            {draft.carry_forward_type === "limited" && number("max_carry_forward_days", "Limit (days)")}
            {number("carry_forward_expiry_days", "Use them within (days)", "Counted from 1 January. 0 means they never expire.")}
          </>
        )}
      </div>

      <h3 style={{ margin: "24px 0 10px", fontSize: 13.5, fontWeight: 700, color: "var(--ink-1)" }}>Rules (optional)</h3>
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <Section title="Who can take it" summary={text.who} open={open === "who"} onToggle={toggle("who")}>
          <Field label="Gender">
            <select value={draft.applicable_gender} onChange={(e) => change({ applicable_gender: e.target.value as LeaveTypeRules["applicable_gender"] })} style={inputStyle}>
              <option value="all">Everyone</option>
              <option value="female">Women only</option>
              <option value="male">Men only</option>
            </select>
          </Field>
          {number("minimum_service_period", "Months of service needed", "0 means from the first day.")}
          <Tick label="Allowed during the notice period" hint="For staff whose exit is recorded in HR > Offboarding." checked={draft.allow_notice_period_leave} onChange={(v) => change({ allow_notice_period_leave: v })} />
          {pick("applicable_departments", "Departments.", departments)}
          {pick("applicable_designations", "Designations.", designations)}
          {pick("applicable_employment_types", "Employment types.", EMPLOYMENT_TYPES)}
        </Section>

        <Section title="When staff can apply" summary={text.when} open={open === "when"} onToggle={toggle("when")}>
          {number("minimum_notice_period", "Notice needed (days)", "0 means they can apply on the same day.")}
          <Tick label="Can be applied for in advance" checked={draft.allow_future_leave} onChange={(v) => change({ allow_future_leave: v })} />
          {draft.allow_future_leave && number("maximum_future_days", "How far ahead (days)", "0 means up to one year.")}
          <Tick label="Can be applied for after it was taken" hint="HR can always record past leave for staff." checked={draft.allow_backdated_leave} onChange={(v) => change({ allow_backdated_leave: v })} />
          {draft.allow_backdated_leave && number("maximum_backdated_days", "How late (days)", "0 means no limit.")}
        </Section>

        <Section title="How long it can be" summary={text.length} open={open === "length"} onToggle={toggle("length")}>
          {number("minimum_leave_duration", "Shortest request (days)", "0 means no minimum.")}
          {number("maximum_leave_duration", "Longest request (days)", "0 means no maximum.")}
          {number("maximum_consecutive_days", "Most days in a row", "Counts back-to-back requests together. 0 means no limit.")}
          <Tick label="Can be joined with other leave" hint="For example Casual Leave on Friday and Sick Leave on Monday." checked={draft.allow_leave_combination} onChange={(v) => change({ allow_leave_combination: v })} />
        </Section>

        <Section title="Holidays and weekly offs during leave" summary={text.offs} open={open === "offs"} onToggle={toggle("offs")}>
          <Tick label="Count holidays as leave" checked={draft.count_holidays_as_leave} onChange={(v) => change({ count_holidays_as_leave: v })} />
          <Tick label="Count weekly offs as leave" hint="Weekly offs come from Settings > Attendance Rules." checked={draft.count_weekoffs_as_leave} onChange={(v) => change({ count_weekoffs_as_leave: v })} />
          {!(draft.count_holidays_as_leave && draft.count_weekoffs_as_leave) && (
            <Tick label="Count days off between two leave days" hint="Saturday to Monday counts as 3 days if Sunday is off. Also called the sandwich rule." checked={draft.sandwich_leave_enabled} onChange={(v) => change({ sandwich_leave_enabled: v })} />
          )}
        </Section>

        <Section title="When the yearly days run out" summary={text.empty} open={open === "empty"} onToggle={toggle("empty")}>
          <Field label="If a request is for more days than are left">
            <select style={inputStyle} value={draft.allow_negative_balance ? "negative" : draft.convert_to_lop ? "unpaid" : "stop"}
              onChange={(e) => change({ allow_negative_balance: e.target.value === "negative", convert_to_lop: e.target.value === "unpaid" })}>
              <option value="stop">Stop the request</option>
              <option value="unpaid">Allow it, extra days are unpaid</option>
              <option value="negative">Allow it, balance goes below zero</option>
            </select>
          </Field>
          <p style={{ margin: 0, fontSize: 12.5, color: "var(--ink-2)", lineHeight: 1.5, alignSelf: "center" }}>
            Unpaid days are shown on the request. They are not taken off the salary by themselves; enter them in Payroll.
          </p>
        </Section>

        <Section title="Documents and note to staff" summary={text.proof} open={open === "proof"} onToggle={toggle("proof")}>
          <Field label="Document to ask for" hint="Staff are told to hand it to HR. The request is not blocked without it.">
            <select style={inputStyle} value={draft.medical_certificate_required ? "medical" : draft.attachment_required ? "any" : "none"}
              onChange={(e) => change({ medical_certificate_required: e.target.value === "medical", attachment_required: e.target.value === "any" })}>
              <option value="none">None</option>
              <option value="medical">Medical certificate</option>
              <option value="any">Any supporting document</option>
            </select>
          </Field>
          {draft.medical_certificate_required && number("medical_certificate_after_days", "Only if longer than (days)", "0 means always.")}
          <div style={{ gridColumn: "1 / -1" }}>
            <Field label="Note shown when staff apply">
              <textarea rows={2} value={draft.policy_note} onChange={(e) => change({ policy_note: e.target.value })} style={{ ...inputStyle, resize: "vertical" }} />
            </Field>
          </div>
        </Section>
      </div>

      <div style={{ marginTop: 22, display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 10, flexWrap: "wrap", borderTop: "1px solid var(--bd)", paddingTop: 18 }}>
        {problem && <span style={{ flex: 1, fontSize: 12.5, color: "var(--ink-2)" }}>{problem}</span>}
        <button type="button" onClick={onCancel} style={{ background: "transparent", border: "1px solid var(--bd-2)", borderRadius: 10, padding: "10px 18px", fontSize: 13, fontWeight: 600, cursor: "pointer", color: "var(--ink-2)" }}>Cancel</button>
        <button type="submit" disabled={saving || !!problem} style={{ background: "var(--pu)", color: "#fff", border: "none", borderRadius: 10, padding: "10px 22px", fontSize: 13, fontWeight: 700, cursor: saving || problem ? "default" : "pointer", opacity: saving || problem ? 0.55 : 1, display: "inline-flex", alignItems: "center", gap: 7 }}>
          {saving ? <Loader2 size={15} className="animate-spin" /> : <CheckCircle2 size={15} />}
          {saving ? "Saving…" : isEditing ? "Save changes" : "Add leave type"}
        </button>
      </div>
    </form>
  );
}
