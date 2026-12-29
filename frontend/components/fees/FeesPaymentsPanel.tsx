"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { useRouter } from "next/navigation";
import { feesApi, listData, FeesSummary } from "@/lib/fees-api";

// ─── Types ────────────────────────────────────────────────────────────────────
type FeedStatus = string;

type FeedItem = {
  id: string;
  initials: string;
  name: string;
  amount: string;
  method: string;
  time: string;
  status: FeedStatus;
  bg: string;
  isNew?: boolean;
};

type TaskBtn = { label: string; variant: "primary" | "outline"; toast: string; href?: string };
type Task = { id: string; color: string; title: string; desc: string; buttons: TaskBtn[] };
type AuditItem = { id: string; initials: string; event: string; desc: string; date: string; bg: string };

// ─── Static data ──────────────────────────────────────────────────────────────
const INITIAL_FEED: FeedItem[] = [];

const FEED_COLORS = ["#3B82F6", "#7C3AED", "#0E7490", "#16a34a", "#d97706", "#9333EA", "#0f766e", "#6D28D9"];

function colorFromKey(key: string): string {
  let hash = 0;
  for (const ch of key) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return FEED_COLORS[hash % FEED_COLORS.length];
}

function normalizePaymentStatus(status: string): FeedStatus {
  const raw = (status || "").toLowerCase();
  if (raw === "posted") return "Posted";
  if (raw === "pending_verification") return "Pending Verification";
  if (raw === "pending_clearance") return "Pending Clearance";
  if (raw === "pending_reconciliation") return "Pending Reconciliation";
  if (raw === "reversed") return "Reversed";
  return raw ? status.replace(/_/g, " ") : "Unknown";
}

function fmtAmt(n: number): string {
  return n.toLocaleString("en-IN");
}

// ─── Styles ───────────────────────────────────────────────────────────────────
const card: React.CSSProperties = {
  background: "#fff",
  border: "1px solid var(--bd, #E8E8EE)",
  borderRadius: 12,
  padding: "20px 24px",
};

function btnStyle(v: "primary" | "outline"): React.CSSProperties {
  return v === "primary"
    ? { height: 32, padding: "0 14px", background: "var(--pu, #6D4AFF)", color: "#fff", border: "none", borderRadius: 6, fontSize: 12.5, fontWeight: 600, cursor: "pointer", whiteSpace: "nowrap" }
    : { height: 32, padding: "0 14px", background: "#fff", color: "var(--ink-1, #181B2A)", border: "1px solid var(--bd, #E8E8EE)", borderRadius: 6, fontSize: 12.5, fontWeight: 500, cursor: "pointer", whiteSpace: "nowrap" };
}

// ─── Component ────────────────────────────────────────────────────────────────
export default function FeesPaymentsPanel() {
  const router = useRouter();
  const [feed, setFeed] = useState<FeedItem[]>(INITIAL_FEED);
  const [kpiData, setKpiData] = useState<FeesSummary | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [auditTrail, setAuditTrail] = useState<AuditItem[]>([]);
  const [autoRefresh, setAutoRefresh] = useState(false);
  const [toast, setToast] = useState("");
  const feedRef = useRef<HTMLDivElement>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(""), 3500);
  }, []);

  useEffect(() => {
    feesApi.assignmentsSummary().then(setKpiData).catch(console.error);

    feesApi.homeDashboard().then(data => {
      if (data) {
        setTasks(data.tasks || []);
        setAuditTrail(data.audit_trail || []);
      }
    }).catch(console.error);
  }, []);

  const fetchFeed = useCallback(() => {
    feesApi.listPayments({ page_size: 50 }).then(res => {
      const payments = listData(res);
      const newFeed: FeedItem[] = payments.map(p => {
        const name = p.student_name;
        const words = name.split(/\s+/).filter(Boolean);
        const initials = words.length ? words[0].charAt(0) + (words.length > 1 ? words[words.length - 1].charAt(0) : "") : "?";
        const paid = new Date(p.paid_at);
        const clock = paid.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: false });
        const time = paid.toDateString() === new Date().toDateString() ? clock : `${paid.toLocaleDateString("en-IN", { day: "2-digit", month: "short" })}, ${clock}`;

        return {
          id: p.id.toString(),
          initials,
          name: name || "Unknown Student",
          amount: fmtAmt(Number(p.amount_paid)),
          method: p.method,
          time,
          status: normalizePaymentStatus(p.status),
          bg: colorFromKey(`${p.student}-${p.id}`),
          isNew: false
        };
      });
      setFeed(newFeed);
    }).catch(console.error);
  }, []);

  useEffect(() => {
    fetchFeed();
  }, [fetchFeed]);

  useEffect(() => {
    if (!autoRefresh) return;
    const t = setInterval(fetchFeed, 5000);
    return () => clearInterval(t);
  }, [autoRefresh, fetchFeed]);

  const dynamicKPIs = [
    { label: "TOTAL ASSIGNED", value: kpiData ? `Rs. ${fmtAmt(Number(kpiData.total_assigned))}` : "Rs. 0", sub: "Net total assigned", border: "#3B82F6" },
    { label: "TOTAL COLLECTED", value: kpiData ? `Rs. ${fmtAmt(Number(kpiData.total_paid))}` : "Rs. 0", sub: "Total payments posted", border: "#16a34a" },
    { label: "OUTSTANDING DUES", value: kpiData ? `Rs. ${fmtAmt(Number(kpiData.total_due))}` : "Rs. 0", sub: "Amount pending collection", border: "#f59e0b" },
    { label: "TOTAL DISCOUNT", value: kpiData ? `Rs. ${fmtAmt(Number(kpiData.total_discount))}` : "Rs. 0", sub: "Discounts & concessions", border: "#8b5cf6" },
  ];

  return (
    <>
      <style>{`
        @keyframes feedIn { from { opacity:0; transform:translateY(-5px) } to { opacity:1; transform:translateY(0) } }
        @keyframes toastUp { from { opacity:0; transform:translateY(8px) } to { opacity:1; transform:translateY(0) } }
      `}</style>

      <div>
        {/* ── Page header ──────────────────────────────────────────── */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 24 }}>
          <div>
            <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: "0.09em", color: "var(--pu, #6D4AFF)", marginBottom: 6, textTransform: "uppercase" }}>
              Fees Command Center
            </div>
            <h1 style={{ margin: "0 0 8px", fontSize: 32, fontWeight: 700, color: "var(--ink-1, #181B2A)", lineHeight: 1.1 }}>
              Home
            </h1>
            <p style={{ margin: 0, fontSize: 14, color: "var(--ink-3, #A0A3B8)", lineHeight: 1.5 }}>
              Daily fee operations, live payment updates, and priority queue for the finance desk.
            </p>
          </div>
          <button
            onClick={() => {
              fetchFeed();
              showToast("Payment feed refreshed from live records.");
            }}
            style={{
              height: 40, padding: "0 20px", flexShrink: 0, marginTop: 8,
              background: "var(--pu, #6D4AFF)", color: "#fff",
              border: "none", borderRadius: 8, fontSize: 13.5, fontWeight: 600,
              cursor: "pointer", boxShadow: "0 2px 8px rgba(109,74,255,0.28)",
            }}
          >
            Refresh Payment Feed
          </button>
        </div>

        {/* ── KPI cards ────────────────────────────────────────────── */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 16, marginBottom: 24 }}>
          {dynamicKPIs.map(kpi => (
            <div key={kpi.label} style={{ ...card, borderLeft: `4px solid ${kpi.border}`, padding: "20px 22px" }}>
              <div style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: "0.07em", color: "var(--ink-3, #A0A3B8)", marginBottom: 14, textTransform: "uppercase" }}>
                {kpi.label}
              </div>
              <div style={{ fontSize: 26, fontWeight: 700, color: "var(--ink-1, #181B2A)", marginBottom: 8, letterSpacing: "-0.5px" }}>
                {kpi.value}
              </div>
              <div style={{ fontSize: 13, color: "var(--ink-3, #A0A3B8)" }}>
                {kpi.sub}
              </div>
            </div>
          ))}
        </div>

        {/* ── Two-column section ───────────────────────────────────── */}
        <div style={{ display: "grid", gridTemplateColumns: "3fr 2fr", gap: 16, marginBottom: 24, alignItems: "start" }}>

          {/* Task Queue */}
          <div style={card}>
            <div style={{ marginBottom: 18 }}>
              <div style={{ fontSize: 15, fontWeight: 600, color: "var(--ink-1, #181B2A)", marginBottom: 4 }}>
                Task Queue
              </div>
              <div style={{ fontSize: 13, color: "var(--ink-3, #A0A3B8)", lineHeight: 1.5 }}>
                Auto-generated actions from dues, cheques, and year-end checks.
              </div>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              {tasks.map(task => (
                <div
                  key={task.id}
                  style={{
                    display: "flex", alignItems: "flex-start", gap: 16,
                    padding: "14px 16px", borderRadius: 10,
                    border: "1px solid var(--bd, #E8E8EE)",
                    borderLeft: `4px solid ${task.color}`,
                  }}
                >
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 13.5, fontWeight: 600, color: "var(--ink-1, #181B2A)", marginBottom: 5, lineHeight: 1.4 }}>
                      {task.title}
                    </div>
                    <div style={{ fontSize: 12.5, color: "var(--ink-3, #A0A3B8)", lineHeight: 1.5 }}>
                      {task.desc}
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 8, flexShrink: 0, alignItems: "flex-start", marginTop: 2 }}>
                    {task.buttons.map(btn => (
                      <button
                        key={btn.label}
                        onClick={() => {
                          showToast(btn.toast);
                          if (btn.href) router.push(btn.href);
                        }}
                        style={btnStyle(btn.variant)}
                      >
                        {btn.label}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Live Payment Feed */}
          <div style={card}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 18 }}>
              <div>
                <div style={{ fontSize: 15, fontWeight: 600, color: "var(--ink-1, #181B2A)", marginBottom: 4 }}>
                  Live Payment Feed
                </div>
                <div style={{ fontSize: 13, color: "var(--ink-3, #A0A3B8)", lineHeight: 1.5 }}>
                  Live payment activity across collection methods.
                </div>
              </div>
              <button
                onClick={() => setAutoRefresh(r => !r)}
                style={{
                  flexShrink: 0, marginLeft: 10,
                  padding: "6px 10px", borderRadius: 6,
                  fontSize: 11.5, fontWeight: 600, cursor: "pointer",
                  lineHeight: 1.3, textAlign: "center",
                  background: autoRefresh ? "#dcfce7" : "var(--bg-1, #f8f8fb)",
                  color: autoRefresh ? "#15803d" : "var(--ink-2, #5B5E72)",
                  border: autoRefresh ? "1px solid #86efac" : "1px solid var(--bd, #E8E8EE)",
                  transition: "all 0.2s",
                }}
              >
                {autoRefresh ? "● Auto-\nrefresh" : "Auto-\nrefresh"}
              </button>
            </div>

            <div ref={feedRef} style={{ maxHeight: 380, overflowY: "auto", scrollbarWidth: "thin", display: "flex", flexDirection: "column", gap: 10, paddingRight: 4 }}>
              {feed.map((item, i) => (
                <div
                  key={item.id}
                  style={{
                    display: "flex", alignItems: "center", gap: 12,
                    padding: "12px 14px",
                    border: "1px solid var(--bd, #E8E8EE)",
                    borderRadius: 10,
                    background: item.isNew ? "#f0fdf4" : "#fff",
                    animation: item.isNew ? "feedIn 0.3s ease" : "none",
                    transition: "background 0.5s ease",
                  }}
                >
                  <div style={{
                    width: 36, height: 36, borderRadius: "50%", flexShrink: 0,
                    background: item.bg, color: "#fff",
                    display: "flex", alignItems: "center", justifyContent: "center",
                    fontSize: 12, fontWeight: 700,
                  }}>
                    {item.initials}
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 13.5, fontWeight: 600, color: "var(--ink-1, #181B2A)", marginBottom: 2 }}>
                      {item.name}
                    </div>
                    <div style={{ fontSize: 12.5, color: "var(--ink-3, #A0A3B8)" }}>
                      Rs. {item.amount} via {item.method} · {item.time}
                    </div>
                  </div>
                  <div style={{
                    fontSize: 12.5, fontWeight: 600, flexShrink: 0,
                    color: item.status === "Posted" ? "#16a34a" : "var(--ink-3, #A0A3B8)",
                  }}>
                    {item.status}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* ── Audit Trail ──────────────────────────────────────────── */}
        <div style={card}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 20 }}>
            <div>
              <div style={{ fontSize: 15, fontWeight: 600, color: "var(--ink-1, #181B2A)", marginBottom: 4 }}>
                Audit Trail
              </div>
              <div style={{ fontSize: 13, color: "var(--ink-3, #A0A3B8)", lineHeight: 1.5 }}>
                Immutable finance events for payment, assignment, concession, and rollover changes.
              </div>
            </div>
          </div>
          <div>
            {auditTrail.map((item, i) => (
              <div key={item.id} style={{
                display: "flex", alignItems: "flex-start", gap: 14,
                padding: "14px 0",
                borderTop: i > 0 ? "1px solid var(--bd, #E8E8EE)" : "none",
              }}>
                <div style={{
                  width: 34, height: 34, borderRadius: "50%", flexShrink: 0,
                  background: item.bg, color: "#fff",
                  display: "flex", alignItems: "center", justifyContent: "center",
                  fontSize: 11, fontWeight: 700,
                }}>
                  {item.initials}
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 13.5, fontWeight: 600, color: "var(--ink-1, #181B2A)", marginBottom: 3 }}>
                    {item.event}
                  </div>
                  <div style={{ fontSize: 13, color: "var(--ink-3, #A0A3B8)", lineHeight: 1.45 }}>
                    {item.desc}
                  </div>
                </div>
                <div style={{ fontSize: 12.5, color: "var(--ink-3, #A0A3B8)", flexShrink: 0, whiteSpace: "nowrap", marginTop: 2 }}>
                  {item.date}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* ── Toast ────────────────────────────────────────────────── */}
        {toast && (
          <div style={{
            position: "fixed", bottom: 24, right: 24,
            background: "#1e293b", color: "#fff",
            padding: "12px 20px", borderRadius: 10,
            fontSize: 13.5, fontWeight: 500, lineHeight: 1.4,
            boxShadow: "0 8px 28px rgba(0,0,0,0.22)",
            zIndex: 9999, maxWidth: 420,
            animation: "toastUp 0.2s ease",
          }}>
            {toast}
          </div>
        )}
      </div>
    </>
  );
}
