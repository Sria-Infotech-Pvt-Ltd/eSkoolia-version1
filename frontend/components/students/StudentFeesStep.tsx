"use client";

import { toLocalISODate } from "@/lib/local-date";
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  feesApi,
  listData,
  type ConcessionRule,
  type FeeSchedule,
  type FeesAssignment,
  type FeesGroup,
  type FeesType,
  scheduleTotal,
} from "@/lib/fees-api";
import { usePermissions } from "@/hooks/usePermissions";

export type FeeLineOverride = {
  overrideAmount?: string;
  specialOfferPct?: string;
  reason?: string;
};

export type FeePlanState = {
  feeGroupId: string;
  concessionId: string; // "" = None
  overrides: Record<number, FeeLineOverride>; // keyed by fees_type id
};

export const EMPTY_FEE_PLAN: FeePlanState = { feeGroupId: "", concessionId: "", overrides: {} };

export type FeeAssignmentPayload = {
  /** The saved fee this changes; missing for a fee that is added. */
  id?: number;
  fees_type: number;
  due_date: string;
  amount: string;
  discount_amount: string;
  concession_amount: string;
  reason: string;
};

export interface StudentFeesStepHandle {
  /** Every resolved fee-plan line, ready to POST to /api/v1/fees/assignments/ (academic_year + student still need to be added by the caller). */
  getAssignmentPayloads: () => FeeAssignmentPayload[];
  hasSelection: () => boolean;
  /** What must be put right before the plan can be saved, or "" when it is fine. */
  problem: () => string;
  /** Edit mode: saved fees of the old group, to be taken off when another group is chosen. */
  feesToRemove: () => FeesAssignment[];
}

export type FeePlanSummary = {
  groupName: string;
  concessionName: string;
  lineCount: number;
  annualTotal: number;
};

interface Props {
  academicYearId: string;
  academicYearName?: string;
  classId: string;
  studentDisplayName: string;
  admissionNo: string;
  isDraft: boolean;
  value: FeePlanState;
  onChange: (next: FeePlanState) => void;
  onSummaryChange?: (summary: FeePlanSummary) => void;
  showToast: (message: string, type?: "success" | "error", durationMs?: number) => void;
  sectionCounter?: string;
  navButtonsSlot?: ReactNode;
  /** Already-saved assignments for this student (edit mode only) — used once to
   * reconstruct the fee group + per-line override amounts so the plan doesn't
   * look unassigned when it already exists. The assignment endpoint upserts by
   * (academic_year, student, fees_type), so re-submitting is safe either way —
   * this is purely so the admin sees the truth instead of a blank plan. */
  existingAssignments?: FeesAssignment[];
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  return (parts[0][0] + (parts[1]?.[0] ?? "")).toUpperCase();
}

function fmtInr(n: number): string {
  return "₹" + (Number.isFinite(n) ? n : 0).toLocaleString("en-IN", { maximumFractionDigits: 2 });
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function todayISO(): string {
  return toLocalISODate();
}

type ResolvedLine = {
  feesType: FeesType;
  schedule: FeeSchedule | null;
  standardAmount: number;
  baseAmount: number;
  isOverridden: boolean;
  concessionPct: number;
  specialOfferPct: number;
  concessionAmount: number;
  finalAmount: number;
  dueDate: string;
  structureLabel: string;
  /** The fee as it is saved now (edit mode). */
  saved?: FeesAssignment;
  /** Saved discount / concession that stays because nothing else was chosen. */
  keptOff: number;
  /** More than one means the fee is split into terms; those are changed from Fees → Assignment. */
  terms: number;
};

const StudentFeesStep = forwardRef<StudentFeesStepHandle, Props>(function StudentFeesStep(
  {
    academicYearId,
    academicYearName,
    classId,
    studentDisplayName,
    admissionNo,
    isDraft,
    value,
    onChange,
    onSummaryChange,
    showToast,
    sectionCounter = "10 / 10",
    navButtonsSlot,
    existingAssignments,
  },
  ref
) {
  const { me, can } = usePermissions();
  // The server lets only these people save a fee plan; everyone else skips this step.
  const canAssignFees = can("fees.fees_master.add");
  const [groups, setGroups] = useState<FeesGroup[]>([]);
  const [types, setTypes] = useState<FeesType[]>([]);
  const [schedules, setSchedules] = useState<FeeSchedule[]>([]);
  const [concessions, setConcessions] = useState<ConcessionRule[]>([]);
  // Unscoped by academic year — used only to tell the admin *which* years have
  // fee groups configured, when the selected year comes back empty.
  const [groupYearsWithData, setGroupYearsWithData] = useState<Set<number>>(new Set());
  const [loading, setLoading] = useState(false);
  const [openOfferFor, setOpenOfferFor] = useState<number | null>(null);
  const isEdit = !isDraft;
  const autoSelectedRef = useRef(false);
  const restoredFromExistingRef = useRef(false);

  useEffect(() => {
    if (!academicYearId || !canAssignFees) return;
    let cancelled = false;
    setLoading(true);
    Promise.all([
      feesApi.listGroups({ academic_year: Number(academicYearId) }),
      feesApi.listTypes({ page_size: 1000 }),
      feesApi.listSchedules({ academic_year: Number(academicYearId) }),
      feesApi.listConcessionRules({ page_size: 200 }),
      feesApi.listGroups(),
    ])
      .then(([g, t, s, c, gAll]) => {
        if (cancelled) return;
        setGroups(listData<FeesGroup>(g));
        setTypes(listData<FeesType>(t));
        setSchedules(listData<FeeSchedule>(s));
        setConcessions(listData<ConcessionRule>(c));
        setGroupYearsWithData(new Set(listData<FeesGroup>(gAll).map((row) => row.academic_year)));
      })
      .catch(() => {
        if (!cancelled) showToast("Failed to load fee configuration. You can skip this step and assign fees later from Fees → Assignment.", "error");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [academicYearId, canAssignFees]);

  const filteredGroups = useMemo(() => {
    const clsNum = Number(classId);
    return groups.filter((g) => {
      if (g.is_active === false) return false;
      if (!g.applicable_classes || g.applicable_classes.length === 0) return true;
      return g.applicable_classes.includes(clsNum);
    });
  }, [groups, classId]);

  const savedByType = useMemo(() => {
    const byType = new Map<number, FeesAssignment & { terms: number }>();
    [...(existingAssignments ?? [])].sort((a, b) => a.due_date.localeCompare(b.due_date)).forEach((a) => {
      const first = byType.get(Number(a.fees_type));
      const add = (x?: string, y?: string) => (Number(x || 0) + Number(y || 0)).toFixed(2);
      byType.set(Number(a.fees_type), first ? {
        ...first, amount: add(first.amount, a.amount), discount_amount: add(first.discount_amount, a.discount_amount),
        concession_amount: add(first.concession_amount, a.concession_amount), terms: first.terms + 1,
      } : { ...a, terms: 1 });
    });
    return byType;
  }, [existingAssignments]);

  // Reconstruct the saved plan from existing FeeAssignment rows (edit mode) once
  // both the assignments and the fee-type pool have arrived, so a student who
  // already has a fee plan doesn't look unassigned — and so the auto-select
  // effect below doesn't grab an unrelated group first. `existingAssignments`
  // is `undefined` while the parent is still fetching it and `[]` once
  // resolved-empty, so the auto-select effect can tell "not known yet" apart
  // from "confirmed nothing to restore."
  useEffect(() => {
    if (restoredFromExistingRef.current) return;
    if (!existingAssignments || existingAssignments.length === 0) return;
    if (types.length === 0) return;
    // The group most of the saved fees belong to (a carried-over balance sits in another one).
    const count = new Map<number, number>();
    existingAssignments.forEach((a) => {
      const id = types.find((t) => t.id === a.fees_type)?.fees_group;
      if (id) count.set(id, (count.get(id) ?? 0) + 1);
    });
    const groupId = [...count].sort((a, b) => b[1] - a[1])[0]?.[0];
    if (!groupId) return;
    restoredFromExistingRef.current = true;
    autoSelectedRef.current = true;
    const overrides: FeePlanState["overrides"] = {};
    savedByType.forEach((a, type) => {
      overrides[type] = { overrideAmount: a.amount };
    });
    onChange({ ...value, feeGroupId: String(groupId), overrides });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [existingAssignments, types]);

  // Auto-select the first applicable group once data loads, so the table isn't empty by default.
  // Not in edit mode: changing a phone number must not charge the student a fee.
  useEffect(() => {
    if (autoSelectedRef.current || isEdit) return;
    if (existingAssignments === undefined) return; // still waiting to know whether to restore instead
    if (value.feeGroupId) {
      autoSelectedRef.current = true;
      return;
    }
    if (filteredGroups.length > 0) {
      autoSelectedRef.current = true;
      onChange({ ...value, feeGroupId: String(filteredGroups[0].id) });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filteredGroups, existingAssignments]);

  const activeConcessions = useMemo(
    () =>
      concessions.filter(
        (c) => (c.status ?? "Active") === "Active" && (!c.academic_year || String(c.academic_year) === academicYearId)
      ),
    [concessions, academicYearId]
  );

  const selectedConcession = useMemo(
    () => activeConcessions.find((c) => String(c.id) === value.concessionId) || null,
    [activeConcessions, value.concessionId]
  );

  const groupTypes = useMemo(() => {
    if (!value.feeGroupId) return [];
    return types.filter(
      (t) =>
        String(t.fees_group) === value.feeGroupId &&
        ((t.status ?? "active").toLowerCase() === "active" || savedByType.has(t.id)) &&
        (!t.academic_year || String(t.academic_year) === academicYearId)
    );
  }, [types, value.feeGroupId, academicYearId, savedByType]);

  const resolvedLines: ResolvedLine[] = useMemo(() => {
    return groupTypes.map((feesType) => {
      const schedule =
        schedules.find(
          (s) =>
            String(s.fee_type) === String(feesType.id) &&
            (!s.fee_group || String(s.fee_group) === value.feeGroupId) &&
            (s.status ?? "active").toLowerCase() === "active"
        ) || null;

      const standardAmount = schedule ? scheduleTotal(schedule) : parseFloat(feesType.amount || "0");
      const override = value.overrides[feesType.id];
      const overrideAmountRaw = override?.overrideAmount?.trim();
      const isOverridden = !!overrideAmountRaw;
      const baseAmount = isOverridden ? parseFloat(overrideAmountRaw as string) || 0 : standardAmount;

      const concessionPct = selectedConcession ? parseFloat(selectedConcession.discount_percentage || "0") : 0;
      const specialOfferRaw = override?.specialOfferPct?.trim();
      const specialOfferPct = specialOfferRaw ? Math.min(100, Math.max(0, parseFloat(specialOfferRaw) || 0)) : 0;
      const totalPct = Math.min(100, concessionPct + specialOfferPct);
      // A discount already agreed stays until another concession or offer is chosen here.
      const saved = savedByType.get(feesType.id);
      const keptOff = saved && (saved.terms > 1 || (!selectedConcession && !specialOfferRaw))
        ? round2(parseFloat(saved.discount_amount || "0") + parseFloat(saved.concession_amount || "0"))
        : 0;
      const concessionAmount = keptOff || round2((baseAmount * totalPct) / 100);
      const finalAmount = round2(baseAmount - concessionAmount);

      const dueDate = saved?.due_date || schedule?.due_date || todayISO();
      const structureLabel = feesType.default_structure || schedule?.collection_frequency || "Custom";

      return {
        feesType,
        schedule,
        standardAmount,
        baseAmount,
        isOverridden,
        concessionPct,
        specialOfferPct,
        concessionAmount,
        finalAmount,
        dueDate,
        structureLabel,
        saved,
        keptOff,
        terms: saved?.terms ?? 0,
      };
    });
  }, [groupTypes, schedules, value.feeGroupId, value.overrides, selectedConcession, savedByType]);

  // In edit mode a fee this student never had is added only when it is filled in or its group is chosen.
  const savedGroupId = useMemo(() => {
    const line = resolvedLines.find((r) => r.saved);
    return line ? String(line.feesType.fees_group) : "";
  }, [resolvedLines]);
  const linesToSave = useMemo(
    () => resolvedLines.filter((r) => {
      const typed = value.overrides[r.feesType.id];
      return !isEdit || r.saved || savedGroupId !== value.feeGroupId || typed?.overrideAmount?.trim() || typed?.specialOfferPct?.trim();
    }),
    [resolvedLines, isEdit, savedGroupId, value.feeGroupId, value.overrides]
  );

  const annualTotal = useMemo(() => linesToSave.reduce((sum, r) => sum + r.finalAmount, 0), [linesToSave]);

  const selectedGroup = useMemo(
    () => filteredGroups.find((g) => String(g.id) === value.feeGroupId) || groups.find((g) => String(g.id) === value.feeGroupId) || null,
    [filteredGroups, groups, value.feeGroupId]
  );

  useEffect(() => {
    onSummaryChange?.({
      groupName: selectedGroup?.name || "",
      concessionName: selectedConcession?.name || "",
      lineCount: linesToSave.length,
      annualTotal,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedGroup, selectedConcession, linesToSave.length, annualTotal]);

  useImperativeHandle(
    ref,
    () => ({
      getAssignmentPayloads: () =>
        linesToSave.filter((r) => r.terms < 2).map((r) => {
          const override = value.overrides[r.feesType.id];
          const reasonParts: string[] = [];
          if (r.isOverridden && r.baseAmount !== r.standardAmount) {
            reasonParts.push(`Amount overridden from ${fmtInr(r.standardAmount)} to ${fmtInr(r.baseAmount)} at enrollment.`);
          }
          if (selectedConcession) {
            reasonParts.push(`Concession applied: ${selectedConcession.name} (${r.concessionPct}%).`);
          }
          if (r.specialOfferPct > 0) {
            reasonParts.push(`Special offer of ${r.specialOfferPct}% applied to ${r.feesType.name}.`);
          }
          if (override?.reason?.trim()) {
            reasonParts.push(`Note: ${override.reason.trim()}`);
          }
          return {
            ...(r.saved ? { id: r.saved.id } : {}),
            fees_type: r.feesType.id,
            due_date: r.dueDate,
            amount: r.baseAmount.toFixed(2),
            discount_amount: r.keptOff ? r.saved?.discount_amount ?? "0.00" : "0.00",
            concession_amount: r.keptOff ? r.saved?.concession_amount ?? "0.00" : r.concessionAmount.toFixed(2),
            reason: reasonParts.join(" "),
          };
        }),
      hasSelection: () => linesToSave.length > 0,
      problem: () => {
        for (const r of linesToSave) {
          const typed = value.overrides[r.feesType.id];
          const amountChanged = !!typed?.overrideAmount?.trim() && Number(typed.overrideAmount) !== Number(r.saved?.amount ?? r.standardAmount);
          if (typed?.overrideAmount?.trim() && !(Number(typed.overrideAmount) >= 0)) return `${r.feesType.name}: enter an amount of 0 or more.`;
          const offer = typed?.specialOfferPct?.trim();
          if (offer && !(Number(offer) >= 0 && Number(offer) <= 100)) return `${r.feesType.name}: the special offer must be between 0 and 100%.`;
          if (r.finalAmount < 0) return `${r.feesType.name}: the discount is more than the fee.`;
          if ((amountChanged || offer) && !typed?.reason?.trim()) return `${r.feesType.name}: enter the reason for the changed fee.`;
        }
        return "";
      },
      feesToRemove: () => {
        if (!isEdit || !value.feeGroupId || linesToSave.length === 0) return [];
        const keep = new Set(resolvedLines.map((r) => r.feesType.id));
        const oldGroups = new Set(types.filter((t) => savedByType.has(t.id) && t.name !== "Previous Year Dues").map((t) => t.fees_group));
        return (existingAssignments ?? []).filter((a) => {
          const type = types.find((t) => t.id === Number(a.fees_type));
          return !!type && !keep.has(type.id) && oldGroups.has(type.fees_group) && type.name !== "Previous Year Dues" && savedGroupId !== value.feeGroupId;
        });
      },
    }),
    [resolvedLines, linesToSave, value.overrides, value.feeGroupId, selectedConcession, existingAssignments, savedByType, savedGroupId, types, isEdit]
  );

  const setOverride = (feesTypeId: number, patch: Partial<FeeLineOverride>) => {
    const next: FeePlanState = {
      ...value,
      overrides: {
        ...value.overrides,
        [feesTypeId]: { ...(value.overrides[feesTypeId] || {}), ...patch },
      },
    };
    onChange(next);
  };

  const statusBadge = isDraft ? "Draft" : "Active";
  const missingPrereqs = !academicYearId || !classId;

  return (
    <section className="fp-shell" id="fees">
      <header className="fp-header">
        <div>
          <p className="fp-eyebrow">Fee assignment &amp; agreement</p>
          <h2 className="fp-title">
            Fee <span className="fp-title-em">plan</span>
          </h2>
          <p className="fp-subtitle">
            Review the fee structure for this student&apos;s group. Override individual amounts where a different
            rate was agreed, apply concessions, and add a reason for any change — creating a logged, auditable fee
            agreement.
          </p>
        </div>
        <span className="fp-counter">{sectionCounter}</span>
      </header>

      {me && !canAssignFees ? (
        <div className="fp-empty">
          Fees are assigned by the accounts office after the student is saved. You can go to the next step.
        </div>
      ) : missingPrereqs ? (
        <div className="fp-empty">
          Select an academic year and class in <strong>Academic placement</strong> first — fee groups are matched to
          the student&apos;s class.
        </div>
      ) : (
        <>
          {isEdit && savedGroupId !== value.feeGroupId && savedByType.size > 0 && value.feeGroupId && (
            <div className="fp-empty" role="alert">
              Another fee group is chosen. When you save, the unpaid fees of the old group are taken off and these are added.
              Fees that already have payments stay.
            </div>
          )}
          <div className="fp-summary">
            <div className="fp-summary-left">
              <span className="fp-avatar">{initials(studentDisplayName)}</span>
              <div>
                <div className="fp-summary-name">
                  {studentDisplayName || "New student"} <span className="fp-badge">{statusBadge}</span>
                </div>
                <div className="fp-summary-meta">
                  {admissionNo ? `ADM-${admissionNo}` : "Admission no. pending"}
                  {selectedConcession ? ` · ${selectedConcession.name}` : ""}
                </div>
              </div>
            </div>
            <div className="fp-summary-right">
              <span className="fp-total-label">Annual total (after all discounts)</span>
              <span className="fp-total-amount">{fmtInr(annualTotal)}</span>
            </div>
          </div>

          <div className="fp-selector-row">
            <span className="fp-selector-label">Fee group</span>
            <div className="fp-pills">
              {filteredGroups.length === 0 ? (
                <span className="fp-hint">
                  {groups.length === 0 && groupYearsWithData.size > 0 && !groupYearsWithData.has(Number(academicYearId))
                    ? `No fee groups are configured for ${academicYearName || "this academic year"} — they've only been set up for a different academic year. Add fee groups for this year in Fees → Fee Groups, or re-check the academic year on Step 2.`
                    : groups.length === 0
                      ? "No fee groups are configured for this school yet — set them up in Fees → Fee Groups, or skip this step and assign fees later."
                      : "None of the configured fee groups apply to this student's class yet."}
                </span>
              ) : (
                filteredGroups.map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    className={`fp-pill ${String(g.id) === value.feeGroupId ? "is-active" : ""}`}
                    onClick={() => onChange({ ...value, feeGroupId: String(g.id) })}
                  >
                    {g.name}
                  </button>
                ))
              )}
            </div>
          </div>

          <div className="fp-selector-row">
            <span className="fp-selector-label">Concession</span>
            <div className="fp-pills">
              <button
                type="button"
                className={`fp-pill ${!value.concessionId ? "is-active" : ""}`}
                onClick={() => onChange({ ...value, concessionId: "" })}
              >
                None
              </button>
              {activeConcessions.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className={`fp-pill ${String(c.id) === value.concessionId ? "is-active" : ""}`}
                  onClick={() => onChange({ ...value, concessionId: String(c.id) })}
                >
                  {c.name}
                  {c.discount_percentage ? ` ${parseFloat(c.discount_percentage)}%` : ""}
                </button>
              ))}
            </div>
          </div>

          {loading ? (
            <div className="fp-empty">Loading fee structure…</div>
          ) : !value.feeGroupId ? (
            <div className="fp-empty">Choose a fee group above to see its fee types.</div>
          ) : resolvedLines.length === 0 ? (
            <div className="fp-empty">
              No active fee types are configured for this group yet. You can skip this step and assign fees later
              from Fees → Assignment.
            </div>
          ) : (
            <div className="fp-table-wrap">
              <table className="fp-table">
                <thead>
                  <tr>
                    <th>Fee type</th>
                    <th>Standard amt</th>
                    <th>Override amount</th>
                    <th>Concession / special offer</th>
                    <th>Final amount</th>
                    <th>Due date</th>
                  </tr>
                </thead>
                <tbody>
                  {resolvedLines.map((r) => {
                    const override = value.overrides[r.feesType.id];
                    return (
                      <tr key={r.feesType.id}>
                        <td>
                          <div className="fp-fee-name">{r.feesType.name}{!linesToSave.includes(r) && <span className="fp-muted"> (not charged)</span>}</div>
                          <span className="fp-structure-badge">{r.structureLabel}</span>
                        </td>
                        <td className="fp-amount-cell">{fmtInr(r.standardAmount)}</td>
                        <td>
                          <input
                            type="number"
                            min={0}
                            className="fp-input"
                            placeholder="As standard"
                            disabled={r.terms > 1}
                            value={override?.overrideAmount ?? ""}
                            onChange={(e) => setOverride(r.feesType.id, { overrideAmount: e.target.value })}
                          />
                        </td>
                        <td>
                          {selectedConcession ? (
                            <div className="fp-concession-line">{selectedConcession.name} ({r.concessionPct}%)</div>
                          ) : r.keptOff > 0 ? (
                            <div className="fp-concession-line">Saved discount {fmtInr(r.keptOff)}</div>
                          ) : (
                            <div className="fp-concession-line fp-muted">{r.specialOfferPct > 0 ? `Special offer ${r.specialOfferPct}% (−${fmtInr(r.concessionAmount)})` : "No concession"}</div>
                          )}
                          {r.terms > 1 ? (
                            <span className="fp-muted">Split into {r.terms} terms. Change it in Fees → Assignment.</span>
                          ) : openOfferFor === r.feesType.id ? (
                            <input
                              type="number"
                              min={0}
                              max={100}
                              autoFocus
                              className="fp-input fp-input-sm"
                              placeholder="Offer %"
                              value={override?.specialOfferPct ?? ""}
                              onChange={(e) => setOverride(r.feesType.id, { specialOfferPct: e.target.value })}
                              onBlur={() => { if (!override?.specialOfferPct) setOpenOfferFor(null); }}
                            />
                          ) : (
                            <button type="button" className="fp-link-btn" onClick={() => setOpenOfferFor(r.feesType.id)}>
                              + Add special offer %
                            </button>
                          )}
                          {r.terms < 2 && (r.isOverridden || r.specialOfferPct > 0) && (
                            <input
                              type="text"
                              className="fp-input fp-input-sm fp-reason-input"
                              placeholder="Reason for this change (needed)"
                              aria-label={`Reason for changing ${r.feesType.name}`}
                              value={override?.reason ?? ""}
                              onChange={(e) => setOverride(r.feesType.id, { reason: e.target.value })}
                            />
                          )}
                        </td>
                        <td className="fp-amount-cell fp-final-amount">{fmtInr(r.finalAmount)}</td>
                        <td>
                          {r.schedule?.term_breakdown && r.schedule.term_breakdown.length > 0 ? (
                            <div className="fp-schedule-chips">
                              {r.schedule.term_breakdown.map((t, i) => (
                                <span key={i} className="fp-schedule-chip">
                                  {t.term_name}: {t.due_date}
                                </span>
                              ))}
                            </div>
                          ) : (
                            <span className="fp-schedule-chip">{r.dueDate}</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan={4}>
                      <strong>Annual total ({linesToSave.length} fee type{linesToSave.length === 1 ? "" : "s"})</strong>
                    </td>
                    <td className="fp-amount-cell fp-final-amount">
                      <strong>{fmtInr(annualTotal)}</strong>
                    </td>
                    <td />
                  </tr>
                </tfoot>
              </table>
            </div>
          )}

          <p className="fp-footnote">
            Fees are assigned once you finish enrollment on the Review step. You can always adjust the plan later
            from Fees → Assignment.
          </p>
        </>
      )}

      {navButtonsSlot}

      <style jsx>{`
        .fp-shell {
          padding: 28px 24px;
        }
        .fp-header {
          display: flex;
          align-items: flex-start;
          justify-content: space-between;
          gap: 16px;
          margin-bottom: 20px;
        }
        .fp-eyebrow {
          margin: 0 0 4px;
          font-size: 11px;
          font-weight: 700;
          letter-spacing: 0.08em;
          text-transform: uppercase;
          color: #6c3ce1;
        }
        .fp-title {
          margin: 0;
          font-size: 26px;
          font-weight: 800;
          color: #111827;
        }
        .fp-title-em {
          font-style: italic;
          color: #6c3ce1;
          font-weight: 600;
        }
        .fp-subtitle {
          margin: 6px 0 0;
          font-size: 13px;
          color: #6b7280;
          max-width: 640px;
          line-height: 1.5;
        }
        .fp-counter {
          flex-shrink: 0;
          font-size: 12px;
          font-weight: 600;
          color: #9ca3af;
          background: #f3f4f6;
          border-radius: 999px;
          padding: 4px 12px;
        }
        .fp-empty {
          padding: 20px;
          border: 1px dashed #e5e7eb;
          border-radius: 12px;
          background: #f9fafb;
          color: #6b7280;
          font-size: 13px;
        }
        .fp-summary {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 16px;
          border: 1px solid #e5e7eb;
          border-radius: 14px;
          padding: 16px 20px;
          margin-bottom: 18px;
          background: #fff;
        }
        .fp-summary-left {
          display: flex;
          align-items: center;
          gap: 12px;
        }
        .fp-avatar {
          width: 40px;
          height: 40px;
          border-radius: 50%;
          background: #ede9fe;
          color: #6c3ce1;
          display: flex;
          align-items: center;
          justify-content: center;
          font-weight: 700;
          font-size: 14px;
          flex-shrink: 0;
        }
        .fp-summary-name {
          font-size: 14px;
          font-weight: 700;
          color: #111827;
          display: flex;
          align-items: center;
          gap: 8px;
        }
        .fp-badge {
          font-size: 10px;
          font-weight: 700;
          padding: 2px 8px;
          border-radius: 999px;
          background: #f3f4f6;
          color: #6b7280;
        }
        .fp-summary-meta {
          margin-top: 2px;
          font-size: 12px;
          color: #9ca3af;
        }
        .fp-summary-right {
          text-align: right;
          flex-shrink: 0;
        }
        .fp-total-label {
          display: block;
          font-size: 10px;
          font-weight: 700;
          letter-spacing: 0.05em;
          text-transform: uppercase;
          color: #9ca3af;
        }
        .fp-total-amount {
          display: block;
          margin-top: 2px;
          font-size: 22px;
          font-weight: 800;
          color: #6c3ce1;
        }
        .fp-selector-row {
          display: flex;
          align-items: center;
          gap: 14px;
          margin-bottom: 12px;
          flex-wrap: wrap;
        }
        .fp-selector-label {
          font-size: 10px;
          font-weight: 700;
          letter-spacing: 0.06em;
          text-transform: uppercase;
          color: #9ca3af;
          width: 90px;
          flex-shrink: 0;
        }
        .fp-pills {
          display: flex;
          gap: 8px;
          flex-wrap: wrap;
        }
        .fp-pill {
          padding: 6px 14px;
          border-radius: 999px;
          border: 1px solid #e5e7eb;
          background: #fff;
          font-size: 12.5px;
          font-weight: 600;
          color: #374151;
          cursor: pointer;
        }
        .fp-pill.is-active {
          border-color: #6c3ce1;
          color: #6c3ce1;
          background: #f5f3ff;
        }
        .fp-hint {
          font-size: 12px;
          color: #9ca3af;
        }
        .fp-table-wrap {
          border: 1px solid #e5e7eb;
          border-radius: 14px;
          overflow-x: auto;
          margin-top: 8px;
        }
        .fp-table {
          width: 100%;
          border-collapse: collapse;
          font-size: 13px;
        }
        .fp-table thead th {
          text-align: left;
          padding: 10px 14px;
          background: #f9fafb;
          color: #9ca3af;
          font-size: 10.5px;
          font-weight: 700;
          letter-spacing: 0.05em;
          text-transform: uppercase;
          border-bottom: 1px solid #e5e7eb;
          white-space: nowrap;
        }
        .fp-table tbody td {
          padding: 12px 14px;
          border-bottom: 1px solid #f3f4f6;
          vertical-align: top;
        }
        .fp-table tfoot td {
          padding: 12px 14px;
          background: #f9fafb;
          font-size: 13px;
          color: #111827;
        }
        .fp-fee-name {
          font-weight: 600;
          color: #111827;
        }
        .fp-structure-badge {
          display: inline-block;
          margin-top: 4px;
          font-size: 10px;
          font-weight: 700;
          padding: 2px 8px;
          border-radius: 999px;
          background: #dcfce7;
          color: #15803d;
        }
        .fp-amount-cell {
          font-weight: 600;
          color: #374151;
          white-space: nowrap;
        }
        .fp-final-amount {
          color: #111827;
          font-weight: 700;
        }
        .fp-input {
          width: 120px;
          padding: 7px 10px;
          border: 1px solid #e5e7eb;
          border-radius: 8px;
          font-size: 13px;
          color: #111827;
          font-family: inherit;
        }
        .fp-input-sm {
          margin-top: 6px;
          width: 100%;
          min-width: 160px;
        }
        .fp-reason-input {
          margin-top: 6px;
        }
        .fp-concession-line {
          font-size: 12.5px;
          color: #374151;
          font-weight: 600;
        }
        .fp-muted {
          color: #9ca3af;
          font-weight: 500;
        }
        .fp-link-btn {
          margin-top: 4px;
          background: none;
          border: none;
          padding: 0;
          color: #6c3ce1;
          font-size: 12px;
          font-weight: 600;
          cursor: pointer;
          text-decoration: underline;
        }
        .fp-schedule-chips {
          display: flex;
          flex-direction: column;
          gap: 4px;
        }
        .fp-schedule-chip {
          display: inline-block;
          font-size: 11px;
          font-weight: 600;
          color: #374151;
          background: #f3f4f6;
          border-radius: 6px;
          padding: 3px 8px;
          white-space: nowrap;
          width: fit-content;
        }
        .fp-footnote {
          margin: 16px 0 0;
          font-size: 12px;
          color: #9ca3af;
        }
      `}</style>
    </section>
  );
});

export default StudentFeesStep;
