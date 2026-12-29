"use client";

/** Settings > Leave Policy: how many levels approve a teacher's leave, and who. Saved as the approval chain's "All Teachers" rule. */
import { useEffect, useState } from "react";
import { deleteApprovalChainPolicy, saveApprovalChainPolicy, useApprovalChainPolicies, useRoleCoverage } from "@/hooks/useHrApi";
import { usePermissions } from "@/hooks/usePermissions";

const START = { levels: 1, l1_approver_role: null as number | null, l2_approver_role: null as number | null, l2_trigger_days: 3, response_window_days: 2 };
const cell: React.CSSProperties = { padding: "10px 12px", borderTop: "1px solid var(--bd)", fontSize: 13, color: "var(--ink-1)", textAlign: "left", verticalAlign: "middle" };
const field: React.CSSProperties = { height: 38, borderRadius: 9, border: "1px solid var(--bd-2)", background: "var(--bg-1)", color: "var(--ink-1)", padding: "0 10px", fontSize: 13, width: "100%", maxWidth: 320 };
const button: React.CSSProperties = { height: 38, padding: "0 16px", borderRadius: 9, border: "1px solid var(--bd-2)", background: "var(--bg-1)", color: "var(--ink-1)", fontSize: 13, fontWeight: 600, cursor: "pointer" };

export function TeacherLeaveApproval() {
  const { can } = usePermissions();
  return can("human_resource.approval_chain.view") ? <Matrix canEdit={can("human_resource.approval_chain.edit")} /> : null;
}

function Matrix({ canEdit }: { canEdit: boolean }) {
  const { data, loading, refetch } = useApprovalChainPolicies();
  const { data: coverage } = useRoleCoverage();
  const rule = data?.results.find((p) => p.for_teachers);
  const [draft, setDraft] = useState(START);
  const [message, setMessage] = useState<{ text: string; bad?: boolean } | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setDraft(rule ? {
      levels: rule.l2_approver_role ? 2 : 1, l1_approver_role: rule.l1_approver_role, l2_approver_role: rule.l2_approver_role,
      l2_trigger_days: rule.l2_trigger_days || START.l2_trigger_days, response_window_days: rule.response_window_days,
    } : START);
  }, [rule]);

  const set = (patch: Partial<typeof START>) => { setMessage(null); setDraft((d) => ({ ...d, ...patch })); };

  const run = async (work: () => Promise<unknown>, done: string) => {
    setSaving(true);
    try {
      await work();
      setMessage({ text: done });
      await refetch();
    } catch (e) {
      setMessage({ text: e instanceof Error ? e.message : "Could not save. Please try again.", bad: true });
    } finally {
      setSaving(false);
    }
  };

  const save = () => {
    const two = draft.levels === 2;
    if (two && !draft.l2_approver_role) return setMessage({ text: "Pick who approves at level 2.", bad: true });
    if (two && draft.l2_approver_role === draft.l1_approver_role) return setMessage({ text: "Pick a different role for each level.", bad: true });
    return void run(() => saveApprovalChainPolicy(rule?.id ?? null, {
      for_teachers: true, is_active: true, l1_approver_role: draft.l1_approver_role, response_window_days: draft.response_window_days,
      l2_approver_role: two ? draft.l2_approver_role : null, l2_trigger_days: two ? draft.l2_trigger_days : 0,
    }), "Saved. New requests from teachers follow this.");
  };

  const roles = (which: "l1_approver_role" | "l2_approver_role", empty: string) => (
    <select aria-label={which === "l1_approver_role" ? "Level 1 approver" : "Level 2 approver"} style={field} disabled={!canEdit}
      value={draft[which] ?? ""} onChange={(e) => set({ [which]: e.target.value ? Number(e.target.value) : null })}>
      <option value="">{empty}</option>
      {(coverage?.roles ?? []).map((r) => (
        <option key={r.id} value={r.id} disabled={!r.resolvable && draft[which] !== r.id}>{r.name}{r.resolvable ? "" : " (nobody has this role)"}</option>
      ))}
    </select>
  );

  if (loading && !data) return null;
  return (
    <section style={{ background: "var(--bg-1)", border: "1px solid var(--bd)", borderRadius: 16, padding: 20, marginTop: 20 }}>
      <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: "var(--ink-1)" }}>Who approves teachers&rsquo; leave</h2>
      <p style={{ margin: "4px 0 14px", fontSize: 13, color: "var(--ink-3)" }}>
        {rule ? "The approver sees the dates, the reason and the suggested substitute, and can change the substitute."
          : "Not set yet: teachers follow the general approval rule in HR → Leave → Configure Policy."}
      </p>
      <label style={{ fontSize: 13, color: "var(--ink-2)", display: "flex", alignItems: "center", gap: 10, marginBottom: 12 }}>
        Approval levels
        <select aria-label="Approval levels" style={{ ...field, width: 220 }} disabled={!canEdit} value={draft.levels} onChange={(e) => set({ levels: Number(e.target.value) })}>
          <option value={1}>One level</option>
          <option value={2}>Two levels</option>
        </select>
      </label>
      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead><tr>{["Level", "Who approves", "For which leave"].map((h) => <th key={h} style={{ ...cell, borderTop: "none", color: "var(--ink-3)", fontWeight: 600 }}>{h}</th>)}</tr></thead>
          <tbody>
            <tr>
              <td style={cell}>1</td>
              <td style={cell}>{roles("l1_approver_role", "Their reporting manager")}</td>
              <td style={cell}>Every leave</td>
            </tr>
            {draft.levels === 2 && (
              <tr>
                <td style={cell}>2</td>
                <td style={cell}>{roles("l2_approver_role", "Pick a role")}</td>
                <td style={cell}>
                  <select aria-label="Level 2 applies to" style={field} disabled={!canEdit} value={draft.l2_trigger_days} onChange={(e) => set({ l2_trigger_days: Number(e.target.value) })}>
                    {Array.from(new Set([1, 2, 3, 4, 5, 7, 10, draft.l2_trigger_days])).sort((a, b) => a - b).map((n) => (
                      <option key={n} value={n}>{n === 1 ? "Every full day or longer" : `${n} days or longer`}</option>
                    ))}
                  </select>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <p style={{ margin: "10px 0 14px", fontSize: 12.5, color: "var(--ink-3)" }}>If nobody holds a role, the reporting manager decides. The school admin can always decide.</p>
      {message && <div role="status" style={{ marginBottom: 12, fontSize: 13, color: message.bad ? "var(--danger)" : "var(--ok)" }}>{message.text}</div>}
      {canEdit && (
        <div style={{ display: "flex", gap: 10 }}>
          <button type="button" disabled={saving} onClick={save} style={{ ...button, background: "var(--pu)", borderColor: "var(--pu)", color: "var(--bg-1)" }}>{saving ? "Saving…" : "Save"}</button>
          {rule && <button type="button" disabled={saving} style={button} onClick={() => void run(() => deleteApprovalChainPolicy(rule.id), "Removed. Teachers follow the general rule again.")}>Use the general rule</button>}
        </div>
      )}
    </section>
  );
}
