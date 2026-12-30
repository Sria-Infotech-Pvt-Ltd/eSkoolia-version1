"use client";

import { Fragment, forwardRef } from "react";
import { AuthImage } from "@/components/shared/AuthImage";
import type { ChildReportCard, ReportCardExtras, ReportCardRow } from "@/lib/api/parent";

const PASS_FAIL: Record<string, { color: string; bg: string }> = {
  Pass: { color: "var(--ok)", bg: "var(--ok-soft)" },
  Fail: { color: "var(--danger)", bg: "var(--danger-soft)" },
  Absent: { color: "var(--ink-3)", bg: "var(--bg-2)" },
};

/** In a narrow place, such as a phone or the teacher's side panel, the remark goes under its subject instead of off the edge. */
const NARROW = `.rc-term{container-type:inline-size}.rc-under{display:none}
@container (max-width:620px){.rc-beside{display:none}.rc-under{display:table-row}.rc-term th,.rc-term td{padding-left:10px!important;padding-right:10px!important}}`;

function Line({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={{ display: "flex", gap: 10, padding: "5px 0", fontSize: 12.5, lineHeight: 1.5 }}>
      <span style={{ flex: "0 0 150px", fontWeight: 600, color: "var(--ink-3)" }}>{label}</span>
      <span style={{ color: "var(--ink-1)" }}>{children}</span>
    </div>
  );
}

function Extras({ card }: { card: ReportCardExtras }) {
  const { attendance, activities, notes, improvement } = card;
  if (!attendance && !activities?.length && !notes && !improvement?.length) return null;
  return (
    <div style={{ padding: "12px 18px", borderTop: "1px solid var(--bd)" }}>
      {attendance && <Line label="Attendance">{attendance.attended} of {attendance.days} days ({attendance.percent}%)</Line>}
      {!!activities?.length && <Line label="Co-scholastic">{activities.join(", ")}</Line>}
      {notes && <Line label="Overall performance">{notes}</Line>}
      {!!improvement?.length && <Line label="Scope for improvement">{improvement.join("; ")}</Line>}
    </div>
  );
}

function Term({ term, rows, card }: { term: string; rows: ReportCardRow[]; card?: ReportCardExtras }) {
  const remarks = Boolean(card?.comments) && rows.some((row) => row.remarks);
  const heads = ["Subject", "Obtained", "Full Marks", "Grade", "Status", ...(remarks ? ["Teacher's remark"] : [])];
  return (
    <div className="rc-term" style={{ border: "1px solid var(--bd)", borderRadius: 14, overflowX: "auto" }}>
      <div style={{ padding: "12px 18px", borderBottom: "1px solid var(--bd)", background: "var(--bg-2)", fontSize: 13, fontWeight: 700, color: "var(--ink-1)" }}>{term}</div>
      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
        <thead>
          <tr style={{ background: "var(--bg-0)" }}>
            {heads.map((head, i) => (
              <th key={head} className={i === 5 ? "rc-beside" : undefined} style={{ padding: "9px 16px", textAlign: i >= 1 && i <= 4 ? "right" : "left", fontWeight: 600, color: "var(--ink-3)", borderBottom: "1px solid var(--bd)", fontSize: 11.5 }}>{head}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => {
            const look = PASS_FAIL[row.pass_fail] ?? PASS_FAIL.Absent;
            return (
              <Fragment key={row.subject}>
              <tr style={{ borderTop: i ? "1px solid var(--bd)" : "none" }}>
                <td style={{ padding: "11px 16px", color: "var(--ink-1)", fontWeight: 500 }}>{row.subject}</td>
                <td style={{ padding: "11px 16px", textAlign: "right", fontWeight: 600, color: "var(--ink-1)" }}>{row.pass_fail === "Absent" ? "—" : row.obtained}</td>
                <td style={{ padding: "11px 16px", textAlign: "right", color: "var(--ink-2)" }}>{row.full_marks}</td>
                <td style={{ padding: "11px 16px", textAlign: "right", fontWeight: 700, color: "var(--pu)" }}>{row.grade || "—"}</td>
                <td style={{ padding: "11px 16px", textAlign: "right" }}>
                  <span style={{ fontSize: 11, fontWeight: 600, color: look.color, background: look.bg, padding: "3px 9px", borderRadius: 20 }}>{row.pass_fail}</span>
                </td>
                {remarks && <td className="rc-beside" style={{ padding: "11px 16px", fontSize: 12, color: "var(--ink-2)", minWidth: 180 }}>{row.remarks}</td>}
              </tr>
              {remarks && row.remarks && (
                <tr className="rc-under"><td colSpan={5} style={{ padding: "0 16px 11px", fontSize: 12, color: "var(--ink-2)" }}>{row.remarks}</td></tr>
              )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
      {card && <Extras card={card} />}
    </div>
  );
}

/** One child's report card with every exam, as the school set it up. The same for parents and teachers, on screen and on paper. */
export const ReportCardSheet = forwardRef<HTMLDivElement, { data: ChildReportCard }>(function ReportCardSheet({ data }, ref) {
  const terms = new Map<string, ReportCardRow[]>();
  data.rows.forEach((row) => terms.set(row.term, [...(terms.get(row.term) ?? []), row]));
  const photo = Object.values(data.cards).find((card) => card.photo)?.photo;
  return (
    <div ref={ref} style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <style>{NARROW}</style>
      <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
        {photo && <AuthImage src={photo} alt="" style={{ width: 64, height: 76, objectFit: "cover", borderRadius: 8, border: "1px solid var(--bd)" }} />}
        <div>
          <div style={{ fontSize: 16, fontWeight: 700, color: "var(--ink-1)" }}>{data.name}</div>
          <div style={{ fontSize: 12.5, color: "var(--ink-3)", marginTop: 3 }}>
            {[data.class_name, data.roll_no && `Roll ${data.roll_no}`, data.admission_no && `Admission no. ${data.admission_no}`].filter(Boolean).join(" · ")}
          </div>
        </div>
      </div>
      {[...terms].map(([term, rows]) => <Term key={term} term={term} rows={rows} card={data.cards[term]} />)}
    </div>
  );
});
