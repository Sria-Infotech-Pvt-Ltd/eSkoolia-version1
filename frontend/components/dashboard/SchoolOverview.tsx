"use client";

/** The school year in figures for the management: money, admissions, students per teacher and attendance. */
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ArrowRight, Download, Table2 } from "lucide-react";
import { apiRequestWithRefresh } from "@/lib/api-auth";
import { saveCsv } from "@/lib/csv";

type Amount = string | number;
type Month = { month: string };
export type OverviewData = {
  year: { id: number; name: string; start: string; end: string } | null;
  years: { id: number; name: string }[];
  until: string;
  fees: {
    billed: Amount; collected: Amount; left: Amount; overdue: Amount; concession: Amount; collected_outside: Amount;
    overdue_students: number; percent: number | null;
    months: (Month & { due: Amount; collected: Amount })[];
    classes: { id: number | null; name: string; billed: Amount; collected: Amount; overdue: Amount; percent: number | null }[];
  } | null;
  spending: { total: Amount; kinds: { name: string; path: string | null; amount: Amount }[]; months: (Month & { amount: Amount })[] } | null;
  admissions: {
    enquiries: number; enrolled: number; percent: number | null; waiting: number; left: number; has_last_year: boolean;
    months: (Month & { enquiries: number; enrolled: number; last_year: number; left: number })[];
    sources: { name: string; enquiries: number; enrolled: number; percent: number | null }[];
  } | null;
  people: {
    students: number; girls: number; boys: number; teachers: number; other_staff: number; per_teacher: number | null; average_section: number | null;
    sections: { id: number; name: string; students: number; places: number }[];
  } | null;
  attendance: { students_percent: number | null; shows_staff: boolean; shows_students: boolean; months: (Month & { students: number | null; staff: number | null })[] } | null;
  notes: { text: string; path: string }[];
};

const FIRST = "var(--pu)", SECOND = "var(--ok)", OTHER = "var(--cat-orange)";
const inr = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });
export const money = (value: Amount) => `₹${inr.format(Number(value))}`;
/** ₹7.48 Cr, ₹21.5 L, ₹4,500 */
export function shortMoney(value: Amount) {
  const n = Number(value), size = Math.abs(n);
  const cut = (by: number) => String(Number((n / by).toFixed(size / by >= 100 ? 0 : size / by >= 10 ? 1 : 2)));
  if (size >= 1e7) return `₹${cut(1e7)} Cr`;
  if (size >= 1e5) return `₹${cut(1e5)} L`;
  return money(n);
}
const monthName = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN", { month: "short" });
const longMonth = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN", { month: "long", year: "numeric" });

type Series = { key: string; name: string; color: string };
type Rows = (Month & Record<string, unknown>)[];

/** One chart with its figures as a table behind a button and as a CSV file. */
function ChartCard({ title, about, rows, series, show, line, file }: {
  title: string; about: string; rows: Rows; series: Series[]; show: (value: Amount) => string; line?: boolean; file: string;
}) {
  const [asTable, setAsTable] = useState(false);
  const data = rows.map((row) => ({ ...row, ...Object.fromEntries(series.map((s) => [s.key, row[s.key] == null ? null : Number(row[s.key])])) }));
  const nothing = data.every((row) => series.every((s) => !(row as Record<string, unknown>)[s.key]));
  const button = { display: "inline-flex", alignItems: "center", padding: 6, border: "1px solid var(--bd)", borderRadius: 8, background: "none", color: "var(--ink-2)", cursor: "pointer" } as const;
  const axis = { tick: { fontSize: 11, fill: "var(--ink-2)" }, axisLine: false, tickLine: false } as const;
  const shared = (
    <>
      <CartesianGrid vertical={false} stroke="var(--bd)" />
      <XAxis dataKey="month" tickFormatter={monthName} {...axis} interval="preserveStartEnd" />
      <YAxis {...axis} width={62} domain={line ? [(low: number) => Math.max(0, Math.floor((low - 1) / 5) * 5), 100] : [0, "auto"]} allowDecimals={false} tickFormatter={(v: number) => show(v)} />
      <Tooltip
        labelFormatter={(label) => longMonth(String(label))} formatter={(value, name) => [show(value as Amount), name]}
        cursor={line ? { stroke: "var(--bd-3)" } : { fill: "var(--bg-2)" }}
        contentStyle={{ borderRadius: 10, border: "1px solid var(--bd)", fontSize: 12.5, background: "var(--bg-1)", color: "var(--ink-1)" }} itemStyle={{ color: "var(--ink-1)" }}
      />
      {series.length > 1 && <Legend iconSize={9} iconType="circle" formatter={(name) => <span style={{ color: "var(--ink-2)", fontSize: 12 }}>{name}</span>} />}
    </>
  );
  return (
    <section aria-label={title} style={card}>
      <div style={{ display: "flex", alignItems: "flex-start", gap: 8, marginBottom: 10 }}>
        <div style={{ flex: 1 }}>
          <h3 style={heading}>{title}</h3>
          <p style={hint}>{about}</p>
        </div>
        <button type="button" style={{ ...button, background: asTable ? "var(--pu-soft)" : "none" }} aria-pressed={asTable} aria-label={`${title}: show as a table`} title="Show as a table" onClick={() => setAsTable((on) => !on)}><Table2 size={14} /></button>
        <button type="button" style={button} aria-label={`${title}: download`} title="Download"
          onClick={() => saveCsv(`${file}.csv`, [["Month", ...series.map((s) => s.name)], ...rows.map((row) => [longMonth(row.month), ...series.map((s) => (row[s.key] ?? "") as string | number)])])}><Download size={14} /></button>
      </div>
      {asTable ? (
        <div style={{ overflowX: "auto" }}>
          <table style={table}>
            <thead><tr><th style={th}>Month</th>{series.map((s) => <th key={s.key} style={thNumber}>{s.name}</th>)}</tr></thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.month}><td style={td}>{longMonth(row.month)}</td>{series.map((s) => <td key={s.key} style={tdNumber}>{row[s.key] == null ? "–" : show(row[s.key] as Amount)}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : nothing ? <p style={{ ...hint, padding: "36px 0", textAlign: "center" }}>Nothing is recorded for this year yet.</p> : (
        <div style={{ height: 230 }}>
          <ResponsiveContainer width="100%" height="100%">
            {line ? (
              <LineChart data={data} margin={{ top: 6, right: 10, bottom: 0, left: 0 }}>
                {shared}
                {series.map((s) => <Line key={s.key} dataKey={s.key} name={s.name} stroke={s.color} strokeWidth={2} dot={{ r: 4, fill: s.color, stroke: "var(--bg-1)", strokeWidth: 2 }} connectNulls type="linear" isAnimationActive={false} />)}
              </LineChart>
            ) : (
              <BarChart data={data} margin={{ top: 6, right: 4, bottom: 0, left: 0 }} barGap={2}>
                {shared}
                {series.map((s) => <Bar key={s.key} dataKey={s.key} name={s.name} fill={s.color} maxBarSize={24} radius={[4, 4, 0, 0]} isAnimationActive={false} />)}
              </BarChart>
            )}
          </ResponsiveContainer>
        </div>
      )}
    </section>
  );
}

function Figure({ label, value, about, title, path }: { label: string; value: string; about?: string; title?: string; path?: string }) {
  const inside = (
    <>
      <div style={{ fontSize: 12, color: "var(--ink-2)" }}>{label}</div>
      <div title={title} style={{ fontSize: 22, fontWeight: 700, color: "var(--ink-1)", lineHeight: 1.35 }}>{value}</div>
      {about && <div style={{ fontSize: 11.5, color: "var(--ink-2)" }}>{about}</div>}
    </>
  );
  const style = { ...card, padding: "13px 16px", textDecoration: "none" };
  return path ? <Link href={path} style={style}>{inside}</Link> : <div style={style}>{inside}</div>;
}

/** A row with a bar for its share. */
function Share({ name, value, percent, over }: { name: string; value: string; percent: number | null; over?: boolean }) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: "minmax(80px, 1fr) 2fr auto", gap: 10, alignItems: "center", fontSize: 12.5, padding: "5px 0" }}>
      <span style={{ color: "var(--ink-1)" }}>{name}</span>
      <span style={{ height: 8, borderRadius: 4, background: "var(--pu-soft)", overflow: "hidden" }}>
        <span style={{ display: "block", height: "100%", width: `${Math.min(percent ?? 0, 100)}%`, background: over ? "var(--danger)" : FIRST, borderRadius: 4 }} />
      </span>
      <span style={{ color: "var(--ink-2)", fontVariantNumeric: "tabular-nums", textAlign: "right" }}>{value}</span>
    </div>
  );
}

function ListCard({ title, about, children }: { title: string; about: string; children: React.ReactNode }) {
  return (
    <section aria-label={title} style={card}>
      <h3 style={heading}>{title}</h3>
      <p style={{ ...hint, marginBottom: 8 }}>{about}</p>
      <div style={{ maxHeight: 260, overflowY: "auto" }}>{children}</div>
    </section>
  );
}

const card = { display: "block", background: "var(--bg-1)", border: "1px solid var(--bd)", borderRadius: 14, padding: "16px 18px", minWidth: 0 } as const;
const heading = { margin: 0, fontSize: 14, fontWeight: 650, color: "var(--ink-1)" } as const;
const hint = { margin: "2px 0 0", fontSize: 12, color: "var(--ink-2)" } as const;
const table = { width: "100%", borderCollapse: "collapse", fontSize: 12.5, fontVariantNumeric: "tabular-nums" } as const;
const th = { textAlign: "left", padding: "6px 8px", color: "var(--ink-2)", fontWeight: 600, borderBottom: "1px solid var(--bd)" } as const;
const thNumber = { ...th, textAlign: "right" } as const;
const td = { padding: "6px 8px", color: "var(--ink-1)", borderBottom: "1px solid var(--bd)" } as const;
const tdNumber = { ...td, textAlign: "right" } as const;
const grid = (least: number) => ({ display: "grid", gridTemplateColumns: `repeat(auto-fit, minmax(min(${least}px, 100%), 1fr))`, gap: 14, marginBottom: 14 }) as const;

export function SchoolOverview() {
  const [year, setYear] = useState("");
  const [data, setData] = useState<OverviewData | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");

  const load = useCallback(async () => {
    setState("loading");
    try {
      setData(await apiRequestWithRefresh<OverviewData>(`/api/v1/dashboard/overview/${year ? `?year=${year}` : ""}`));
      setState("ready");
    } catch {
      setState("failed");
    }
  }, [year]);
  useEffect(() => { void load(); }, [load]);

  if (state === "failed") {
    return <div role="alert" style={{ ...card, marginBottom: 28, fontSize: 13, color: "var(--ink-1)" }}>The school year figures could not be loaded. <button type="button" className="link" onClick={() => void load()} style={{ border: 0, background: "none", color: "var(--pu)", cursor: "pointer", fontWeight: 600 }}>Try again</button></div>;
  }
  if (!data) return <div style={{ ...card, marginBottom: 28, height: 180 }} aria-busy="true" aria-label="Loading the school year figures" />;
  if (!data.year) return <div style={{ ...card, marginBottom: 28, fontSize: 13, color: "var(--ink-2)" }}>The figures appear here once an academic year is set up.</div>;

  const { fees, spending, admissions, people, attendance, notes } = data;
  if (!fees && !spending && !admissions && !people && !attendance) return null;
  const has = (...parts: unknown[]) => parts.some(Boolean);
  const flow = fees && spending
    ? fees.months.map((m, n) => ({ month: m.month, came: m.collected, went: spending.months[n]?.amount ?? 0 })) : [];
  const named = data.year.name;

  return (
    <div style={{ marginBottom: 32, opacity: state === "loading" ? 0.6 : 1 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12, flexWrap: "wrap" }}>
        <h2 style={{ margin: 0, flex: 1, fontSize: 13, fontWeight: 600, color: "var(--ink-2)", textTransform: "uppercase", letterSpacing: "0.08em" }}>The school year in figures</h2>
        <select aria-label="Academic year" value={year || String(data.year.id)} onChange={(e) => setYear(e.target.value)}
          style={{ padding: "7px 10px", borderRadius: 9, border: "1px solid var(--bd-3)", background: "var(--bg-1)", color: "var(--ink-1)", fontSize: 13 }}>
          {data.years.map((y) => <option key={y.id} value={y.id}>{y.name}</option>)}
        </select>
      </div>

      {notes.length > 0 && (
        <section aria-label="Worth a look" style={{ ...card, marginBottom: 14 }}>
          <h3 style={heading}>Worth a look</h3>
          <ul style={{ listStyle: "none", margin: "6px 0 0", padding: 0 }}>
            {notes.map((n) => (
              <li key={n.text}><Link href={n.path} style={{ display: "flex", alignItems: "center", gap: 8, padding: "7px 0", fontSize: 13, color: "var(--ink-1)", textDecoration: "none" }}><span style={{ flex: 1 }}>{n.text}</span><ArrowRight size={14} color="var(--ink-2)" aria-hidden /></Link></li>
            ))}
          </ul>
        </section>
      )}

      <div style={grid(170)}>
        {fees && <>
          <Figure label="Fees for the year" value={shortMoney(fees.billed)} title={money(fees.billed)} about={`after ${shortMoney(fees.concession)} of concessions`} />
          <Figure label="Collected" value={shortMoney(fees.collected)} title={money(fees.collected)} about={fees.percent == null ? undefined : `${fees.percent}% of the year's fees`} path="/reports/accounts/fee-collection" />
          <Figure label="Overdue" value={shortMoney(fees.overdue)} title={money(fees.overdue)} about={`${fees.overdue_students} students past the due date`} path="/fees/dues-reminders" />
        </>}
        {spending && <Figure label="Recorded spending" value={shortMoney(spending.total)} title={money(spending.total)} about="salaries only if in the ledger" />}
        {admissions && <Figure label="Admission enquiries" value={String(admissions.enquiries)} about={`${admissions.enrolled} enrolled${admissions.percent == null ? "" : ` (${admissions.percent}%)`}`} path="/admissions/analytics" />}
        {people && <>
          <Figure label="Students per teacher" value={people.per_teacher == null ? "–" : String(people.per_teacher)} about={`${people.students} students, ${people.teachers} teachers`} />
          <Figure label="Girls and boys" value={`${people.girls} : ${people.boys}`} about={people.average_section == null ? undefined : `${people.average_section} students in a section on average`} />
        </>}
        {attendance && attendance.shows_students && <Figure label="Student attendance" value={attendance.students_percent == null ? "–" : `${attendance.students_percent}%`} about="this year so far" path="/reports/students/attendance" />}
      </div>

      {has(fees, spending) && (
        <div style={grid(420)}>
          {fees && <ChartCard title="Fees due and collected" about="Each month: fees that fell due, and money that came in" file={`fees-${named}`} rows={fees.months} show={shortMoney}
            series={[{ key: "due", name: "Fell due", color: FIRST }, { key: "collected", name: "Collected", color: SECOND }]} />}
          {fees && spending && <ChartCard title="Money in and out" about="Fees collected, and the costs recorded in the ERP" file={`money-${named}`} rows={flow} show={shortMoney}
            series={[{ key: "came", name: "Came in", color: SECOND }, { key: "went", name: "Went out", color: OTHER }]} />}
          {fees && <ListCard title="Collection by class" about="Share of the year's fees that is paid">
            {fees.classes.map((c) => <Share key={String(c.id)} name={c.name} percent={c.percent} value={`${c.percent ?? 0}%, ${shortMoney(c.overdue)} overdue`} />)}
          </ListCard>}
          {spending && spending.kinds.length > 0 && <ListCard title="Where the money went" about="Costs recorded in the ERP this year">
            {spending.kinds.map((k) => <Share key={k.name} name={k.name} value={money(k.amount)} percent={(Number(k.amount) * 100) / (Number(spending.total) || 1)} />)}
          </ListCard>}
        </div>
      )}
      {admissions && (
        <div style={grid(420)}>
          <ChartCard title="Admissions by month" about={admissions.has_last_year ? "Enquiries this year and in the same month last year" : "Enquiries, and how many of them enrolled"} file={`admissions-${named}`} rows={admissions.months} show={(v) => inr.format(Number(v))}
            series={[{ key: "enquiries", name: "Enquiries", color: FIRST }, admissions.has_last_year ? { key: "last_year", name: "Last year", color: OTHER } : { key: "enrolled", name: "Enrolled", color: SECOND }]} />
          <ListCard title="Where enquiries come from" about="Share of each source that enrolled">
            {admissions.sources.length === 0 && <p style={hint}>No enquiries this year yet.</p>}
            {admissions.sources.map((s) => <Share key={s.name} name={s.name} percent={s.percent} value={`${s.enrolled} of ${s.enquiries}`} />)}
          </ListCard>
        </div>
      )}
      {has(people, attendance) && (
        <div style={grid(420)}>
          {attendance && <ChartCard line title="Attendance by month" about="Share of school days attended" file={`attendance-${named}`} rows={attendance.months} show={(v) => `${Number(v)}%`}
            series={[...(attendance.shows_students ? [{ key: "students", name: "Students", color: FIRST }] : []), ...(attendance.shows_staff ? [{ key: "staff", name: "Staff", color: OTHER }] : [])]} />}
          {people && <ListCard title="Students in each section" about="Compared with the places in the section">
            {people.sections.map((s) => <Share key={s.id} name={s.name} percent={s.places ? (s.students * 100) / s.places : 0} over={s.places > 0 && s.students > s.places} value={`${s.students} of ${s.places}${s.places > 0 && s.students > s.places ? ", over" : ""}`} />)}
          </ListCard>}
        </div>
      )}
    </div>
  );
}
