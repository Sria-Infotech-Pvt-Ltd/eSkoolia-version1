"use client";

import { useEffect, useState } from "react";
import { apiRequestWithRefresh } from "@/lib/api-auth";
import { buildPaginationQuery, extractListData, extractPaginationMeta, type ListApiResponse } from "@/lib/pagination";
import { ExportButton } from "@/components/common/ExportButton";
import { PaginationControls } from "@/components/common/PaginationControls";
import { fetchAllRows } from "@/lib/csv";

interface AuditLogEntry {
  id: number;
  actor_name: string;
  action: string;
  object_type: string;
  object_id: string;
  ip_address: string | null;
  created_at: string;
}

const NO_FILTERS = { module: "", action: "", actor: "", date_from: "", date_to: "" };

export function AuditLogPanel() {
  const [entries, setEntries] = useState<AuditLogEntry[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [page, setPage] = useState(1);
  const pageSize = 20;
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [filters, setFilters] = useState(NO_FILTERS);
  const change = (part: Partial<typeof NO_FILTERS>) => setFilters((now) => ({ ...now, ...part }));

  const load = async (targetPage: number, wanted = filters) => {
    setLoading(true);
    setError(null);
    try {
      const query = buildPaginationQuery(targetPage, pageSize, wanted);
      const data = await apiRequestWithRefresh<ListApiResponse<AuditLogEntry>>(`/api/v1/settings/audit-log/?${query}`);
      setEntries(extractListData(data));
      setTotalCount(extractPaginationMeta(data)?.count ?? extractListData(data).length);
      setPage(targetPage);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load audit log.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div style={{ background: "var(--bg-1)", border: "1px solid var(--bd)", borderRadius: 18, boxShadow: "var(--sh-1)", padding: "28px 30px" }}>
      <h1 style={{ fontSize: 34, fontWeight: 600, color: "var(--ink-1)", margin: "0 0 5px", lineHeight: 1.05, letterSpacing: "-0.03em", display: "flex", alignItems: "baseline", gap: 10, flexWrap: "wrap" }}>
        Audit{" "}
        <em style={{ fontFamily: "var(--font-instrument-serif,'Instrument Serif',Georgia,serif)", fontWeight: 400, fontStyle: "italic", color: "var(--pu)", fontSize: 38, letterSpacing: "-0.02em" }}>
          Log
        </em>
      </h1>
      <p style={{ margin: 0, fontSize: 13, color: "var(--ink-2)", marginTop: 10, lineHeight: 1.55 }}>
        Every change made through the Settings module — leave policy, holidays, SMTP, documents, attendance rules.
      </p>

      <div style={{ marginTop: 20, display: "flex", gap: 10, flexWrap: "wrap" }}>
        <input placeholder="Module (e.g. LeaveType)" value={filters.module} onChange={(e) => change({ module: e.target.value })} style={{ border: "1px solid var(--bd)", borderRadius: 10, padding: "8px 10px", fontSize: 13 }} />
        <input placeholder="Action contains…" value={filters.action} onChange={(e) => change({ action: e.target.value })} style={{ border: "1px solid var(--bd)", borderRadius: 10, padding: "8px 10px", fontSize: 13 }} />
        <input placeholder="Actor username" value={filters.actor} onChange={(e) => change({ actor: e.target.value })} style={{ border: "1px solid var(--bd)", borderRadius: 10, padding: "8px 10px", fontSize: 13 }} />
        <input type="date" aria-label="From date" value={filters.date_from} onChange={(e) => change({ date_from: e.target.value })} style={{ border: "1px solid var(--bd)", borderRadius: 10, padding: "8px 10px", fontSize: 13 }} />
        <input type="date" aria-label="To date" value={filters.date_to} onChange={(e) => change({ date_to: e.target.value })} style={{ border: "1px solid var(--bd)", borderRadius: 10, padding: "8px 10px", fontSize: 13 }} />
        <button onClick={() => void load(1)} style={{ background: "var(--pu)", color: "#fff", border: "none", borderRadius: 10, padding: "8px 16px", fontSize: 13, fontWeight: 600, cursor: "pointer" }}>
          Filter
        </button>
        <button
          onClick={() => { setFilters(NO_FILTERS); void load(1, NO_FILTERS); }}
          style={{ background: "transparent", border: "1px solid var(--bd)", borderRadius: 10, padding: "8px 16px", fontSize: 13, cursor: "pointer", color: "var(--ink-2)" }}
        >
          Clear
        </button>
        <ExportButton
          name="audit-log"
          load={() => fetchAllRows<AuditLogEntry>(`/api/v1/settings/audit-log/?${new URLSearchParams(Object.entries(filters).filter(([, v]) => v))}`)}
          columns={[
            { header: "When", value: (r) => new Date(r.created_at).toLocaleString("en-IN") }, { header: "Actor", value: (r) => r.actor_name },
            { header: "Action", value: (r) => r.action }, { header: "Object", value: (r) => `${r.object_type} ${r.object_id}`.trim() },
            { header: "IP", value: (r) => r.ip_address },
          ]}
        />
      </div>

      {error && <div style={{ marginTop: 16, color: "var(--err)", fontSize: 13 }}>{error}</div>}
      {loading && <div style={{ marginTop: 24, color: "var(--ink-2)", fontSize: 14 }}>Loading…</div>}

      {!loading && (
        <>
          <table style={{ width: "100%", marginTop: 20, borderCollapse: "collapse", fontSize: 13 }}>
            <thead>
              <tr style={{ textAlign: "left", color: "var(--ink-2)", borderBottom: "1px solid var(--bd)" }}>
                <th style={{ padding: "8px 6px" }}>When</th>
                <th style={{ padding: "8px 6px" }}>Actor</th>
                <th style={{ padding: "8px 6px" }}>Action</th>
                <th style={{ padding: "8px 6px" }}>Object</th>
                <th style={{ padding: "8px 6px" }}>IP</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((e) => (
                <tr key={e.id} style={{ borderBottom: "1px solid var(--bd)" }}>
                  <td style={{ padding: "8px 6px", color: "var(--ink-2)" }}>{new Date(e.created_at).toLocaleString()}</td>
                  <td style={{ padding: "8px 6px", color: "var(--ink-1)" }}>{e.actor_name}</td>
                  <td style={{ padding: "8px 6px", color: "var(--ink-1)" }}>{e.action}</td>
                  <td style={{ padding: "8px 6px", color: "var(--ink-2)" }}>{e.object_type} {e.object_id && `#${e.object_id}`}</td>
                  <td style={{ padding: "8px 6px", color: "var(--ink-2)" }}>{e.ip_address ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {entries.length === 0 && <div style={{ marginTop: 16, color: "var(--ink-2)", fontSize: 14 }}>No matching audit entries.</div>}

          <div style={{ marginTop: 16 }}>
            <PaginationControls
              currentPage={page}
              totalPages={Math.max(1, Math.ceil(totalCount / pageSize))}
              totalItems={totalCount}
              pageSize={pageSize}
              loading={loading}
              onPageChange={(p) => void load(p)}
              onPageSizeChange={() => {}}
              pageSizeOptions={[pageSize]}
            />
          </div>
        </>
      )}
    </div>
  );
}
