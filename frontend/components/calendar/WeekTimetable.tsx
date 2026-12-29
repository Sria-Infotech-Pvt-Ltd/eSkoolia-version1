"use client";

/** A class's week as one table: days across, periods down, today marked. */
import type { TimetableSlotItem } from "@/lib/api/parent";

const DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
const TINTS = [["var(--pu-soft)", "var(--pu-deep)"], ["var(--ok-soft)", "var(--ok)"], ["var(--warn-soft)", "var(--warn)"], ["var(--info-soft)", "var(--info)"], ["var(--danger-soft)", "var(--danger)"]];
const tint = (name: string) => TINTS[Array.from(name).reduce((sum, ch) => sum + ch.charCodeAt(0), 0) % TINTS.length];
const title = (day: string) => day[0].toUpperCase() + day.slice(1);
const cell = { border: "1px solid var(--bd)", padding: 6, verticalAlign: "top" } as const;

export function WeekTimetable({ slots }: { slots: TimetableSlotItem[] }) {
  const at = (s: TimetableSlotItem) => `${s.start_time ?? ""}|${s.end_time ?? ""}`;
  const days = DAYS.filter((d) => slots.some((s) => s.day_of_week?.toLowerCase() === d));
  const times = [...new Set(slots.map(at))].sort();
  const today = DAYS[(new Date().getDay() + 6) % 7];

  return (
    <div style={{ overflowX: "auto" }}>
      <table style={{ width: "100%", minWidth: 90 + days.length * 120, borderCollapse: "collapse", tableLayout: "fixed" }}>
        <thead>
          <tr>
            <th style={{ ...cell, width: 90, fontSize: 12, color: "var(--ink-2)", background: "var(--bg-2)" }}>Time</th>
            {days.map((d) => (
              <th key={d} scope="col" style={{ ...cell, fontSize: 12.5, color: d === today ? "var(--pu)" : "var(--ink-1)", background: d === today ? "var(--pu-tint)" : "var(--bg-2)" }}>
                {title(d)}{d === today ? " (today)" : ""}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {times.map((time) => {
            const [from, to] = time.split("|");
            return (
              <tr key={time}>
                <th scope="row" style={{ ...cell, fontSize: 12, fontWeight: 600, color: "var(--ink-2)", whiteSpace: "nowrap" }}>{from || "\u2014"}{to && <><br />{to}</>}</th>
                {days.map((d) => (
                  <td key={d} style={{ ...cell, background: d === today ? "var(--pu-tint)" : undefined }}>
                    {slots.filter((s) => s.day_of_week?.toLowerCase() === d && at(s) === time).map((s, i) => {
                      const [bg, fg] = tint(s.subject || "?");
                      return (
                        <div key={i} style={{ background: bg, borderRadius: 8, padding: "6px 8px" }}>
                          <div style={{ fontSize: 12.5, fontWeight: 700, color: fg }}>{s.subject || "\u2014"}</div>
                          {s.teacher && <div style={{ fontSize: 11, color: "var(--ink-2)", marginTop: 2 }}>{s.teacher}</div>}
                          {s.room && <div style={{ fontSize: 11, color: "var(--ink-3)" }}>Room {s.room}</div>}
                        </div>
                      );
                    })}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
