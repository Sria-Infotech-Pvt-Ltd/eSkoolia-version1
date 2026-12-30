"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Activity, Download, GraduationCap, Lightbulb, Phone, RefreshCw, Target, TrendingUp, Trophy } from "lucide-react";
import { ErpPage, ErpStat } from "@/components/common/ErpPage";
import { errorText, gradeLabel } from "@/lib/admissionEnquiry";
import { apiRequestWithRefresh } from "@/lib/api-auth";
import { saveCsv } from "@/lib/csv";
import { toLocalISODate } from "@/lib/local-date";

type TrendMonth = { month: string; inquiries: number; contacted: number; visited: number; enrolled: number };
type AnalyticsData = {
  total: number;
  contacted: number;
  visited: number;
  enrolled: number;
  declined: number;
  contact_rate_pct: number;
  visit_rate_pct: number;
  enroll_rate_pct: number;
  monthly_trend: TrendMonth[];
  by_source: { source__name: string | null; count: number; enrolled: number }[];
  by_grade: { school_class__name: string | null; count: number }[];
  counsellor_stats: { assigned: string; total: number; enrolled: number; contacted: number; conversion_pct: number }[];
  channel_breakdown: { channel: string; count: number }[];
};

const PERIODS = [
  { id: "month", label: "This Month" },
  { id: "quarter", label: "Last 90 Days" },
  { id: "year", label: "This Year" },
  { id: "all", label: "All Time" },
] as const;
type Period = (typeof PERIODS)[number]["id"];

const CHANNELS: Record<string, string> = { call: "Phone call", whatsapp: "WhatsApp", sms: "SMS", email: "Email", walk_in: "Campus visit" };
const sourceName = (name: string | null) => name || "Not recorded";
const share = (part: number, whole: number) => (whole ? Math.round((part / whole) * 1000) / 10 : 0);
const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
const monthName = (iso: string) => new Date(`${iso}-01T00:00:00`).toLocaleDateString("en-IN", { month: "short", year: "2-digit" });

function exportCSV(data: AnalyticsData, period: Period) {
  saveCsv(`admissions-analytics-${period}-${toLocalISODate()}.csv`, [
    ["Period", PERIODS.find((p) => p.id === period)!.label],
    ["Metric", "Value"],
    ["Total enquiries", data.total],
    ["Contacted", data.contacted],
    ["Visited", data.visited],
    ["Converted to students", data.enrolled],
    ["Dropped", data.declined],
    ["Contact rate %", data.contact_rate_pct],
    ["Visit rate %", data.visit_rate_pct],
    ["Conversion rate %", data.enroll_rate_pct],
    [],
    ["Month", "Enquiries", "Contacted", "Visited", "Converted"],
    ...data.monthly_trend.map((m) => [monthName(m.month), m.inquiries, m.contacted, m.visited, m.enrolled]),
    [],
    ["Source", "Enquiries", "Converted"],
    ...data.by_source.map((s) => [sourceName(s.source__name), s.count, s.enrolled]),
    [],
    ["Grade", "Enquiries"],
    ...data.by_grade.map((g) => [gradeLabel(g.school_class__name, "Not recorded"), g.count]),
    [],
    ["Counsellor", "Enquiries", "Contacted", "Converted", "Conversion %"],
    ...data.counsellor_stats.map((c) => [c.assigned, c.total, c.contacted, c.enrolled, c.conversion_pct]),
    [],
    ["Contact channel", "Contacts"],
    ...data.channel_breakdown.map((c) => [CHANNELS[c.channel] ?? c.channel, c.count]),
  ]);
}

function Panel({ icon: Icon, title, note, children }: { icon: React.ElementType; title: string; note?: string; children: ReactNode }) {
  return (
    <section className="erp-panel erp-panel--pad">
      <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold" style={{ color: "var(--ink-1)" }}>
        <Icon size={15} strokeWidth={1.8} style={{ color: "var(--erp-primary)" }} aria-hidden />
        {title}
        {note ? <span className="ml-auto text-xs font-normal" style={{ color: "var(--ink-3)" }}>{note}</span> : null}
      </h2>
      {children}
    </section>
  );
}

/** One row per name with a bar, so lengths compare directly. */
function Bars({ rows, empty }: { rows: { name: string; value: number; of: number; detail: string }[]; empty: string }) {
  if (rows.length === 0) return <p className="py-5 text-center text-sm" style={{ color: "var(--ink-3)" }}>{empty}</p>;
  return (
    <ul className="m-0 grid list-none gap-3 p-0">
      {rows.map((row) => (
        <li key={row.name} title={`${row.name}: ${row.detail}`}>
          <div className="mb-1 flex justify-between gap-3 text-xs">
            <span className="truncate font-medium" style={{ color: "var(--ink-1)" }}>{row.name}</span>
            <span className="flex-shrink-0 tabular-nums" style={{ color: "var(--ink-2)" }}>{row.detail}</span>
          </div>
          <div className="h-2 overflow-hidden rounded" style={{ background: "var(--pu-soft)" }}>
            <div className="h-full rounded-r transition-[width] duration-700" style={{ width: `${row.of ? (row.value / row.of) * 100 : 0}%`, background: "var(--erp-primary)" }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

const tick = { fontSize: 11, fill: "var(--ink-3)" };

function Trend({ months }: { months: TrendMonth[] }) {
  const rows = months.map((m) => ({ ...m, month: monthName(m.month) }));
  return (
    <>
      <ResponsiveContainer width="100%" height={196}>
        <AreaChart data={rows} margin={{ top: 8, right: 16, bottom: 0, left: -22 }}>
          <CartesianGrid vertical={false} stroke="var(--erp-row)" />
          <XAxis dataKey="month" tick={tick} axisLine={false} tickLine={false} interval={0} padding={{ left: 12, right: 12 }} />
          <YAxis allowDecimals={false} tick={tick} axisLine={false} tickLine={false} />
          <Tooltip contentStyle={{ borderRadius: 10, border: "1px solid var(--erp-line)", fontSize: 12 }} itemStyle={{ color: "var(--ink-1)" }} />
          <Area type="linear" dataKey="inquiries" name="Enquiries" stroke="var(--erp-primary)" fill="var(--erp-primary)" fillOpacity={0.08} strokeWidth={2} dot={{ r: 3 }} />
          <Area type="linear" dataKey="enrolled" name="Converted" stroke="#0d9488" fill="none" strokeWidth={2} dot={{ r: 3 }} />
        </AreaChart>
      </ResponsiveContainer>
      <div className="mt-2 flex gap-4 text-xs" style={{ color: "var(--ink-2)" }}>
        <span className="flex items-center gap-1.5"><span className="h-0.5 w-3 rounded" style={{ background: "var(--erp-primary)" }} />Enquiries</span>
        <span className="flex items-center gap-1.5"><span className="h-0.5 w-3 rounded" style={{ background: "#0d9488" }} />Converted to students</span>
      </div>
    </>
  );
}

export function AdmissionsAnalytics() {
  const [period, setPeriod] = useState<Period>("all");
  const [data, setData] = useState<AnalyticsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const latest = useRef(0);

  const load = useCallback(async (wanted: Period) => {
    // Only the newest request may fill the page: a slow older answer would show another period's figures.
    const request = ++latest.current;
    setLoading(true);
    setError("");
    try {
      const response = await apiRequestWithRefresh<{ data: AnalyticsData }>(`/api/v1/admissions/analytics/overview/?period=${wanted}`);
      if (request === latest.current) setData(response.data);
    } catch (reason) {
      if (request !== latest.current) return;
      setData(null);
      setError(errorText(reason, "Unable to load the analytics. Please try again."));
    } finally {
      if (request === latest.current) setLoading(false);
    }
  }, []);

  useEffect(() => { void load(period); }, [load, period]);

  const bestSource = data?.by_source.filter((s) => s.source__name && s.enrolled > 0).sort((a, b) => b.enrolled - a.enrolled)[0];
  const topGrade = data?.by_grade.find((g) => g.school_class__name);
  const waiting = data ? data.total - data.contacted : 0;
  const steps = data ? [
    { name: "Enquiries", value: data.total },
    { name: "Contacted", value: data.contacted },
    { name: "Visited", value: data.visited },
    { name: "Converted", value: data.enrolled },
  ] : [];
  const mostGrade = Math.max(0, ...(data?.by_grade.map((g) => g.count) ?? []));
  const mostSource = Math.max(0, ...(data?.by_source.map((s) => s.count) ?? []));
  const contacts = data?.channel_breakdown.reduce((sum, c) => sum + c.count, 0) ?? 0;

  return (
    <ErpPage
      title="Admissions"
      accent="Analytics"
      sub="Conversion insights and pipeline health"
      actions={<>
        <div className="flex flex-wrap gap-1" role="group" aria-label="Period">
          {PERIODS.map((p) => (
            <button key={p.id} type="button" aria-pressed={period === p.id} onClick={() => setPeriod(p.id)}
              className={period === p.id ? "erp-btn erp-btn--primary" : "erp-btn"}>{p.label}</button>
          ))}
        </div>
        <button type="button" onClick={() => void load(period)} disabled={loading} title="Refresh" aria-label="Refresh" className="erp-btn">
          <RefreshCw size={14} className={loading ? "animate-spin" : undefined} />
        </button>
        <button type="button" onClick={() => data && exportCSV(data, period)} disabled={!data || loading} className="erp-btn"><Download size={14} /> Export CSV</button>
      </>}
    >
      {error && <div role="alert" className="erp-notice">{error}</div>}
      {!data && loading && <div className="erp-empty"><RefreshCw size={16} className="animate-spin" />Loading analytics…</div>}

      {data && (
        <div aria-busy={loading} style={{ opacity: loading ? 0.6 : 1, transition: "opacity .2s" }}>
          <div className="erp-stats">
            <ErpStat label="Total enquiries" value={data.total} hint={plural(data.declined, "dropped", "dropped")} />
            <ErpStat label="Contact rate" value={`${data.contact_rate_pct}%`} hint={`${data.contacted} contacted`} />
            <ErpStat label="Visit rate" value={`${data.visit_rate_pct}%`} hint={plural(data.visited, "family visited", "families visited")} />
            <ErpStat label="Conversion rate" value={`${data.enroll_rate_pct}%`} hint={`${data.enrolled} became students`} />
          </div>

          <div className="mb-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Panel icon={Target} title="Conversion Funnel" note="Share of all enquiries">
              <Bars
                empty="No enquiries in this period."
                rows={data.total === 0 ? [] : steps.map((step, i) => ({
                  ...step,
                  of: data.total,
                  detail: `${step.value} · ${share(step.value, data.total)}%${i > 0 && steps[i - 1].value > step.value ? ` · ${steps[i - 1].value - step.value} fewer than ${steps[i - 1].name.toLowerCase()}` : ""}`,
                }))}
              />
            </Panel>
            <Panel icon={TrendingUp} title="6-Month Trend" note="By enquiry month, for every period">
              <Trend months={data.monthly_trend} />
            </Panel>
            <Panel icon={Activity} title="Source Performance">
              <Bars
                empty="No enquiries in this period."
                rows={data.by_source.map((s) => ({
                  name: sourceName(s.source__name), value: s.count, of: mostSource,
                  detail: `${plural(s.count, "enquiry", "enquiries")} · ${s.enrolled} converted (${share(s.enrolled, s.count)}%)`,
                }))}
              />
            </Panel>
            <Panel icon={GraduationCap} title="Grade Demand">
              <Bars
                empty="No enquiries in this period."
                rows={data.by_grade.map((g) => ({
                  name: gradeLabel(g.school_class__name, "Not recorded"), value: g.count, of: mostGrade,
                  detail: `${plural(g.count, "enquiry", "enquiries")} · ${share(g.count, data.total)}%`,
                }))}
              />
            </Panel>
          </div>

          <div className="mb-4">
            <Panel icon={Trophy} title="Counsellor Leaderboard" note="Conversion = students ÷ assigned enquiries">
              {data.counsellor_stats.length === 0 ? (
                <p className="py-5 text-center text-sm" style={{ color: "var(--ink-3)" }}>No enquiry in this period has a counsellor. Set one with Edit or with Assign.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm tabular-nums">
                    <thead>
                      <tr className="text-left text-xs" style={{ color: "var(--erp-th)" }}>
                        <th className="px-2 py-2 font-semibold">Counsellor</th>
                        {["Enquiries", "Contacted", "Converted", "Conversion"].map((h) => <th key={h} className="px-2 py-2 text-right font-semibold">{h}</th>)}
                      </tr>
                    </thead>
                    <tbody>
                      {data.counsellor_stats.map((c) => (
                        <tr key={c.assigned} style={{ borderTop: "1px solid var(--erp-row)" }}>
                          <td className="px-2 py-2.5 font-medium">{c.assigned}</td>
                          <td className="px-2 py-2.5 text-right">{c.total}</td>
                          <td className="px-2 py-2.5 text-right">{c.contacted}</td>
                          <td className="px-2 py-2.5 text-right">{c.enrolled}</td>
                          <td className="px-2 py-2.5 text-right font-semibold">{c.conversion_pct}%</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Panel>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Panel icon={Phone} title="Contact Channels Used" note={plural(contacts, "contact made", "contacts made")}>
              <Bars
                empty="No calls or messages were logged in this period."
                rows={data.channel_breakdown.map((c) => ({
                  name: CHANNELS[c.channel] ?? c.channel, value: c.count, of: contacts, detail: `${c.count} · ${share(c.count, contacts)}%`,
                }))}
              />
            </Panel>
            <Panel icon={Lightbulb} title="Key Insights">
              <ul className="m-0 grid list-disc gap-2 pl-4 text-sm" style={{ color: "var(--ink-2)" }}>
                {data.total === 0 && <li>There are no enquiries in this period yet.</li>}
                {waiting > 0 && <li><strong>{plural(waiting, "enquiry is", "enquiries are")}</strong> still waiting for a first contact.</li>}
                {bestSource && <li><strong>{bestSource.source__name}</strong> brings the most students ({bestSource.enrolled} of {data.enrolled}).</li>}
                {data.total > 0 && data.enrolled === 0 && <li>None of this period&apos;s enquiries has become a student yet.</li>}
                {topGrade && <li><strong>{gradeLabel(topGrade.school_class__name, "")}</strong> has the most enquiries ({topGrade.count}).</li>}
              </ul>
            </Panel>
          </div>
        </div>
      )}
    </ErpPage>
  );
}
