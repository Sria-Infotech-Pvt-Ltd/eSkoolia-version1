"use client";

import { useEffect, useRef, useState } from "react";
import {
  RefreshCw, Users2, FileText, Scale, Pencil, Trash2, Plus, CheckCircle2, Loader2,
  AlertTriangle, History as HistoryIcon, CircleOff, CalendarDays,
} from "lucide-react";
import { apiRequestWithRefresh } from "@/lib/api-auth";
import { extractListData, type ListApiResponse } from "@/lib/pagination";
import { LEAVE_TYPE_DEFAULTS, LeaveTypeForm, describeRules, type LeaveTypeRules, type LookupItem } from "./LeaveTypeForm";
import { TeacherLeaveApproval } from "./TeacherLeaveApproval";
import { useUnsavedChangesGuard } from "@/contexts/UnsavedChangesContext";

interface LeavePolicy extends LeaveTypeRules {
  id: number;
  is_builtin: boolean;
}

interface AuditEntry {
  id: number;
  actor_name: string;
  action: string;
  created_at: string;
}

const HISTORY_LABELS: Record<string, string> = {
  "leave_policy.create": "Created",
  "leave_policy.update": "Changed",
  "leave_policy.delete": "Deleted",
};

function formatDate(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

type StatTone = "purple" | "blue" | "amber" | "rose";
const STAT_TONES: Record<StatTone, { bg: string; fg: string }> = {
  purple: { bg: "var(--pu-tint)", fg: "var(--pu)" },
  blue: { bg: "var(--info-soft)", fg: "var(--info)" },
  amber: { bg: "var(--warn-soft)", fg: "var(--warn)" },
  rose: { bg: "var(--danger-soft)", fg: "var(--danger)" },
};

function StatTile({ icon: Icon, tone, label, value }: { icon: typeof CalendarDays; tone: StatTone; label: string; value: React.ReactNode }) {
  const t = STAT_TONES[tone];
  return (
    <div style={{ display: "flex", gap: 9, alignItems: "flex-start", padding: "9px 11px", borderRadius: 10, background: "var(--bg-2)" }}>
      <div style={{ flexShrink: 0, width: 26, height: 26, borderRadius: 8, background: t.bg, color: t.fg, display: "flex", alignItems: "center", justifyContent: "center" }}>
        <Icon size={13} strokeWidth={2.25} />
      </div>
      <div style={{ minWidth: 0 }}>
        <div style={{ fontSize: 9.5, fontWeight: 700, color: "var(--ink-3)", textTransform: "uppercase", letterSpacing: "0.04em" }}>{label}</div>
        <div style={{ fontSize: 12.5, fontWeight: 700, color: "var(--ink-1)", marginTop: 1, lineHeight: 1.3 }}>{value}</div>
      </div>
    </div>
  );
}

function IconButton({ icon: Icon, label, onClick, disabled, tone = "neutral" }: {
  icon: typeof Pencil; label: string; onClick: () => void; disabled?: boolean; tone?: "neutral" | "purple" | "ok" | "danger";
}) {
  const toneColor = tone === "purple" ? "var(--pu)" : tone === "ok" ? "var(--ok)" : tone === "danger" ? "var(--danger)" : "var(--ink-2)";
  return (
    <button
      className="lp-icon-btn"
      onClick={onClick}
      disabled={disabled}
      style={{
        display: "inline-flex", alignItems: "center", gap: 5, background: "var(--bg-1)",
        border: "1px solid var(--bd-2)", borderRadius: 8, padding: "6px 11px", fontSize: 11.5, fontWeight: 600,
        cursor: disabled ? "default" : "pointer", color: toneColor, opacity: disabled ? 0.55 : 1,
      }}
    >
      <Icon size={12} strokeWidth={2.25} />
      {label}
    </button>
  );
}

export function LeavePolicyPanel() {
  const [policies, setPolicies] = useState<LeavePolicy[]>([]);
  const [departments, setDepartments] = useState<LookupItem[]>([]);
  const [designations, setDesignations] = useState<LookupItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);

  const [wizardOpen, setWizardOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [draft, setDraft] = useState<LeaveTypeRules>(LEAVE_TYPE_DEFAULTS);
  const [saving, setSaving] = useState(false);
  const openSnapshotRef = useRef<LeaveTypeRules>(LEAVE_TYPE_DEFAULTS);

  const [historyOpenId, setHistoryOpenId] = useState<number | null>(null);
  const [history, setHistory] = useState<AuditEntry[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const [policiesData, deptData, desigData] = await Promise.all([
        apiRequestWithRefresh<ListApiResponse<LeavePolicy>>("/api/v1/settings/leave-policy/?page_size=1000"),
        apiRequestWithRefresh<ListApiResponse<LookupItem>>("/api/v1/hr/departments/?page_size=200").catch(() => []),
        apiRequestWithRefresh<ListApiResponse<LookupItem>>("/api/v1/hr/designations/?page_size=200").catch(() => []),
      ]);
      setPolicies(extractListData(policiesData));
      setDepartments(extractListData(deptData as ListApiResponse<LookupItem>));
      setDesignations(extractListData(desigData as ListApiResponse<LookupItem>));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load leave policies.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const startCreate = () => {
    setEditingId(null);
    setDraft(LEAVE_TYPE_DEFAULTS);
    openSnapshotRef.current = LEAVE_TYPE_DEFAULTS;
    setWizardOpen(true);
  };

  const startEdit = (policy: LeavePolicy) => {
    setEditingId(policy.id);
    setDraft(policy);
    openSnapshotRef.current = policy;
    setWizardOpen(true);
  };

  const closeWizard = () => {
    setWizardOpen(false);
    setEditingId(null);
  };

  const buildPayload = () =>
    Object.fromEntries(Object.keys(LEAVE_TYPE_DEFAULTS).map((key) => [key, draft[key as keyof LeaveTypeRules]]));

  const handleSubmit = async () => {
    setSaving(true);
    setError(null);
    setSuccess(null);
    try {
      if (editingId) {
        const updated = await apiRequestWithRefresh<LeavePolicy>(`/api/v1/settings/leave-policy/${editingId}/`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(buildPayload()),
        });
        setPolicies((prev) => prev.map((p) => (p.id === editingId ? updated : p)));
        setSuccess("Leave type updated.");
      } else {
        const created = await apiRequestWithRefresh<LeavePolicy>("/api/v1/settings/leave-policy/", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(buildPayload()),
        });
        setPolicies((prev) => [...prev, created]);
        setSuccess("Leave type created.");
      }
      closeWizard();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save leave type.");
      throw err;
    } finally {
      setSaving(false);
    }
  };

  const isDirty = wizardOpen && JSON.stringify(draft) !== JSON.stringify(openSnapshotRef.current);
  useUnsavedChangesGuard(isDirty, () => handleSubmit());

  const handleDelete = async (policy: LeavePolicy) => {
    if (!confirm(`Delete "${policy.name}"? This cannot be undone.`)) return;
    setBusyId(policy.id);
    setError(null);
    try {
      await apiRequestWithRefresh(`/api/v1/settings/leave-policy/${policy.id}/`, { method: "DELETE" });
      setPolicies((prev) => prev.filter((p) => p.id !== policy.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete leave type — it may be built-in or already in use.");
    } finally {
      setBusyId(null);
    }
  };

  const toggleHistory = async (policy: LeavePolicy) => {
    if (historyOpenId === policy.id) {
      setHistoryOpenId(null);
      return;
    }
    setHistoryOpenId(policy.id);
    setHistoryLoading(true);
    try {
      const data = await apiRequestWithRefresh<ListApiResponse<AuditEntry>>(
        `/api/v1/settings/audit-log/?module=LeaveType&object_id=${policy.id}`
      );
      setHistory(extractListData(data));
    } catch {
      setHistory([]);
    } finally {
      setHistoryLoading(false);
    }
  };

  return (
    <div style={{ background: "var(--bg-1)", border: "1px solid var(--bd)", borderRadius: 18, boxShadow: "var(--sh-1)", padding: "26px 28px" }}>
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 16, flexWrap: "wrap" }}>
        <div>
          <h1 style={{ fontSize: 34, fontWeight: 600, color: "var(--ink-1)", margin: 0, lineHeight: 1.05, letterSpacing: "-0.03em", display: "flex", alignItems: "baseline", gap: 10, flexWrap: "wrap" }}>
            Leave{" "}
            <em style={{ fontFamily: "var(--font-instrument-serif,'Instrument Serif',Georgia,serif)", fontWeight: 400, fontStyle: "italic", color: "var(--pu)", fontSize: 38, letterSpacing: "-0.02em" }}>
              Policy
            </em>
          </h1>
          <p style={{ margin: 0, fontSize: 13, color: "var(--ink-2)", marginTop: 10, lineHeight: 1.55, maxWidth: 560 }}>
            The kinds of leave staff can take, and the rules each request is checked against. Leave requests and
            the days each role gets are in <a href="/hr/leave" style={{ color: "var(--pu)", fontWeight: 600 }}>HR &gt; Leave</a>.
          </p>
        </div>
        {!loading && !wizardOpen && policies.length > 0 && (
          <button className="lp-primary-btn" onClick={startCreate} style={{ background: "var(--pu)", color: "#fff", border: "none", borderRadius: 9, padding: "10px 18px", fontSize: 13, fontWeight: 700, cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
            <Plus size={14} strokeWidth={2.5} /> Add leave type
          </button>
        )}
      </div>

      {error && (
        <div style={{ marginTop: 18, display: "flex", alignItems: "center", gap: 8, color: "var(--danger)", background: "var(--danger-soft)", borderRadius: 10, padding: "10px 14px", fontSize: 13, fontWeight: 500 }}>
          <AlertTriangle size={15} /> {error}
        </div>
      )}
      {success && (
        <div style={{ marginTop: 18, display: "flex", alignItems: "center", gap: 8, color: "var(--ok)", background: "var(--ok-soft)", borderRadius: 10, padding: "10px 14px", fontSize: 13, fontWeight: 500 }}>
          <CheckCircle2 size={15} /> {success}
        </div>
      )}
      {loading && (
        <div style={{ marginTop: 28, display: "flex", alignItems: "center", gap: 10, color: "var(--ink-2)", fontSize: 14 }}>
          <Loader2 size={16} className="lp-spin" /> Loading leave types…
        </div>
      )}

      {!loading && !wizardOpen && policies.length === 0 && (
        <div style={{ marginTop: 24, border: "1px dashed var(--bd-3)", borderRadius: 14, padding: "34px 24px", textAlign: "center", background: "radial-gradient(circle at 50% 0%, var(--pu-tint), transparent 70%)" }}>
          <div style={{ width: 44, height: 44, borderRadius: 13, background: "var(--pu-tint)", color: "var(--pu)", display: "flex", alignItems: "center", justifyContent: "center", margin: "0 auto 14px" }}>
            <CalendarDays size={21} strokeWidth={2} />
          </div>
          <h2 style={{ fontSize: 16, fontWeight: 700, color: "var(--ink-1)", margin: "0 0 6px" }}>Set up your first leave type</h2>
          <p style={{ margin: "0 auto 18px", maxWidth: 420, fontSize: 12.5, color: "var(--ink-2)", lineHeight: 1.6 }}>
            A name and the days a year are enough to start, for example Casual Leave with 12 days.
          </p>
          <button className="lp-primary-btn" onClick={startCreate} style={{ background: "var(--pu)", color: "#fff", border: "none", borderRadius: 9, padding: "10px 20px", fontSize: 13, fontWeight: 700, cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 6 }}>
            <Plus size={14} strokeWidth={2.5} /> Add leave type
          </button>
        </div>
      )}

      {!loading && !wizardOpen && policies.length > 0 && (
        <>
          <div style={{ marginTop: 20, display: "flex", flexDirection: "column", gap: 12 }}>
            {policies.map((p) => {
              const rules = describeRules(p, departments, designations);
              return (
              <div key={p.id} style={{ position: "relative", borderRadius: 13, padding: "14px 16px 12px 18px", background: "var(--bg-1)", border: "1px solid var(--bd)", boxShadow: "var(--sh-1)", overflow: "hidden" }}>
                <div style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: 3, background: p.is_active ? "var(--pu)" : "var(--bd-3)" }} />

                <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                    <div style={{ flexShrink: 0, width: 32, height: 32, borderRadius: 9, background: "var(--bg-2)", color: "var(--ink-2)", display: "flex", alignItems: "center", justifyContent: "center" }}>
                      <CalendarDays size={15} strokeWidth={2} />
                    </div>
                    <div>
                      <div style={{ display: "flex", alignItems: "center", gap: 7, flexWrap: "wrap" }}>
                        <strong style={{ color: "var(--ink-1)", fontSize: 14, fontWeight: 700 }}>{p.name}</strong>
                        {p.is_builtin && (
                          <span style={{ fontSize: 9.5, color: "var(--ink-2)", border: "1px solid var(--bd-2)", borderRadius: 999, padding: "2px 7px", fontWeight: 700 }}>Built-in</span>
                        )}
                        {!p.is_active && (
                          <span style={{ display: "inline-flex", alignItems: "center", gap: 3, fontSize: 9.5, color: "var(--danger)", background: "var(--danger-soft)", fontWeight: 700, borderRadius: 999, padding: "2px 7px" }}>
                            <CircleOff size={9} /> Not in use
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: 11, color: "var(--ink-3)", marginTop: 1 }}>
                        {p.max_days_per_year ? `${p.max_days_per_year} days a year` : "No yearly limit"} · {p.is_paid ? "Paid" : "Unpaid"} · {p.allow_half_day ? "Half days allowed" : "Full days only"}
                      </div>
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
                    <IconButton icon={Pencil} label="Edit" tone="purple" onClick={() => startEdit(p)} />
                    {!p.is_builtin && (
                      <IconButton icon={Trash2} label="Delete" tone="danger" onClick={() => void handleDelete(p)} disabled={busyId === p.id} />
                    )}
                  </div>
                </div>

                <div style={{ marginTop: 12, display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 8 }}>
                  <StatTile icon={Users2} tone="amber" label="Who" value={rules.who} />
                  <StatTile icon={Scale} tone="purple" label="When days run out" value={rules.empty} />
                  <StatTile icon={RefreshCw} tone="blue" label="End of year" value={rules.carry} />
                  <StatTile icon={FileText} tone="rose" label="Document" value={rules.proof} />
                </div>

                <div style={{ marginTop: 8, display: "flex", justifyContent: "flex-end" }}>
                  <button className="lp-link-btn" onClick={() => void toggleHistory(p)} style={{ background: "none", border: "none", padding: 0, fontSize: 11, fontWeight: 600, color: "var(--pu)", cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 4 }}>
                    <HistoryIcon size={12} /> {historyOpenId === p.id ? "Hide history" : "View history"}
                  </button>
                </div>

                {historyOpenId === p.id && (
                  <div style={{ marginTop: 8, borderTop: "1px solid var(--bd)", paddingTop: 9 }}>
                    {historyLoading && (
                      <span style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11.5, color: "var(--ink-2)" }}>
                        <Loader2 size={12} className="lp-spin" /> Loading…
                      </span>
                    )}
                    {!historyLoading && history.length === 0 && <span style={{ fontSize: 11.5, color: "var(--ink-2)" }}>No history yet.</span>}
                    {!historyLoading && history.length > 0 && (
                      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                        {history.map((h) => (
                          <div key={h.id} style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 11.5, color: "var(--ink-2)" }}>
                            <span style={{ width: 5, height: 5, borderRadius: "50%", background: "var(--pu)", flexShrink: 0 }} />
                            <span style={{ color: "var(--ink-3)" }}>{formatDate(h.created_at)}</span>
                            <span>—</span>
                            <strong style={{ color: "var(--ink-1)", fontWeight: 600 }}>{HISTORY_LABELS[h.action] ?? h.action}</strong>
                            <span>by {h.actor_name}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
              );
            })}
          </div>

        </>
      )}

      {wizardOpen && (
        <LeaveTypeForm
          draft={draft}
          setDraft={setDraft}
          isEditing={editingId !== null}
          saving={saving}
          departments={departments}
          designations={designations}
          onCancel={closeWizard}
          onSubmit={() => void handleSubmit().catch(() => {})}
        />
      )}

      <TeacherLeaveApproval />

      <CarryForwardSection />

      <style jsx>{`
        .lp-icon-btn:hover:not(:disabled) { background: var(--bg-2); border-color: var(--bd-3); }
        .lp-primary-btn:hover { background: var(--pu-deep); }
        .lp-link-btn:hover { text-decoration: underline; }
        .lp-spin { animation: lp-rotate 0.8s linear infinite; }
        @keyframes lp-rotate { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
      `}</style>
    </div>
  );
}

interface CarryForwardRow {
  staff_id: number;
  staff_name: string;
  leave_type_id: number;
  leave_type_name: string;
  carried_forward: string | number;
  skipped_reason: string | null;
}

interface CarryForwardLogRow {
  id: number;
  from_year: number;
  to_year: number;
  executed_by_name: string;
  process_mode: string;
  total_processed: number;
  total_skipped: number;
  total_failed: number;
  is_completed: boolean;
  created_at: string;
}

function CarryForwardSection() {
  const thisYear = new Date().getFullYear();
  const [fromYear, setFromYear] = useState(thisYear - 1);
  const toYear = fromYear + 1;
  const [rows, setRows] = useState<CarryForwardRow[] | null>(null);
  const [history, setHistory] = useState<CarryForwardLogRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const loadHistory = async () => {
    try {
      const data = await apiRequestWithRefresh<ListApiResponse<CarryForwardLogRow>>("/api/v1/settings/leave-carry-forward/history/?page_size=1000");
      setHistory(extractListData(data));
    } catch {
      // non-fatal — history is supplementary
    }
  };

  useEffect(() => {
    void loadHistory();
  }, []);

  const handlePreview = async () => {
    setLoading(true);
    setError(null);
    setSuccess(null);
    try {
      const data = await apiRequestWithRefresh<{ rows: CarryForwardRow[] }>("/api/v1/settings/leave-carry-forward/preview/", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ from_year: fromYear, to_year: toYear }),
      });
      setRows(data.rows);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to preview carry-forward.");
    } finally {
      setLoading(false);
    }
  };

  const handleRun = async () => {
    setLoading(true);
    setError(null);
    setSuccess(null);
    try {
      const log = await apiRequestWithRefresh<CarryForwardLogRow>("/api/v1/settings/leave-carry-forward/run/", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ from_year: fromYear, to_year: toYear }),
      });
      setSuccess(`Done. ${log.total_processed} moved, ${log.total_skipped} had nothing to move${log.total_failed ? `, ${log.total_failed} failed` : ""}.`);
      setRows(null);
      await loadHistory();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to run carry-forward.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={{ marginTop: 36, paddingTop: 24, borderTop: "1px solid var(--bd)" }}>
      <h2 style={{ fontSize: 18, fontWeight: 700, color: "var(--ink-1)", margin: 0 }}>Move unused days to next year</h2>
      <p style={{ margin: "6px 0 0", fontSize: 13, color: "var(--ink-2)" }}>
        Do this once, after the year ends, for leave types that allow it. Check the list first; nothing is saved until you press Move days.
      </p>

      {error && <div style={{ marginTop: 14, color: "var(--danger)", fontSize: 13 }}>{error}</div>}
      {success && <div style={{ marginTop: 14, color: "var(--ok)", fontSize: 13 }}>{success}</div>}

      <div style={{ marginTop: 16, display: "flex", gap: 10, alignItems: "flex-end", flexWrap: "wrap" }}>
        <label style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 13, color: "var(--ink-2)" }}>
          From year
          <input type="number" value={fromYear} onChange={(e) => { setFromYear(Number(e.target.value)); setRows(null); }} style={{ border: "1px solid var(--bd)", borderRadius: 10, padding: "8px 10px", fontSize: 14, width: 100 }} />
        </label>
        <span style={{ fontSize: 13, color: "var(--ink-2)", padding: "9px 4px" }}>to {toYear}</span>
        <button onClick={() => void handlePreview()} disabled={loading} style={{ background: "transparent", border: "1px solid var(--pu)", borderRadius: 10, padding: "9px 18px", fontSize: 13, cursor: "pointer", color: "var(--pu)" }}>
          {loading ? "…" : "Check the list"}
        </button>
        {rows && rows.length > 0 && (
          <button onClick={() => void handleRun()} disabled={loading} style={{ background: "var(--pu)", color: "#fff", border: "none", borderRadius: 10, padding: "9px 18px", fontSize: 13, fontWeight: 600, cursor: loading ? "default" : "pointer" }}>
            {loading ? "…" : "Move days"}
          </button>
        )}
      </div>

      {rows && (
        <div style={{ marginTop: 16 }}>
          {rows.length === 0 ? (
            <div style={{ color: "var(--ink-2)", fontSize: 13 }}>No unused days to move from {fromYear}.</div>
          ) : (
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
              <thead>
                <tr style={{ textAlign: "left", color: "var(--ink-2)", borderBottom: "1px solid var(--bd)" }}>
                  <th style={{ padding: "6px" }}>Staff</th>
                  <th style={{ padding: "6px" }}>Leave Type</th>
                  <th style={{ padding: "6px" }}>Days to move</th>
                  <th style={{ padding: "6px" }}>Note</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i} style={{ borderBottom: "1px solid var(--bd)" }}>
                    <td style={{ padding: "6px" }}>{r.staff_name}</td>
                    <td style={{ padding: "6px" }}>{r.leave_type_name}</td>
                    <td style={{ padding: "6px" }}>{r.carried_forward}</td>
                    <td style={{ padding: "6px", color: "var(--ink-2)" }}>{r.skipped_reason ?? ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {history.length > 0 && (
        <div style={{ marginTop: 24 }}>
          <h3 style={{ fontSize: 13, fontWeight: 700, color: "var(--ink-1)", textTransform: "uppercase", letterSpacing: "0.03em" }}>Done before</h3>
          <div style={{ marginTop: 8, display: "flex", flexDirection: "column", gap: 6 }}>
            {history.map((h) => (
              <div key={h.id} style={{ display: "flex", justifyContent: "space-between", fontSize: 13, color: "var(--ink-2)", padding: "6px 0", borderBottom: "1px solid var(--bd)" }}>
                <span>{h.from_year} → {h.to_year} by {h.executed_by_name}</span>
                <span>{h.total_processed} moved · {h.total_skipped} had none · {h.total_failed} failed</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
