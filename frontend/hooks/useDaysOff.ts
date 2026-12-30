"use client";
/** Holidays and weekly offs of the week being looked at, from the student or the staff calendar. */
import { useEffect, useState } from "react";
import { apiRequestWithRefresh } from "@/lib/api-auth";
import { toLocalISODate } from "@/lib/local-date";

export interface DayOff { name: string; kind: "holiday" | "weekly_off" }
export interface DaysOff {
  /** By date, YYYY-MM-DD. */
  days: Record<string, DayOff>;
  /** Weekdays off (Monday = 0) by class id for students, by role id or "usual" for staff. */
  week_offs: Record<string, number[]>;
}

export const STUDENT_DAYS_OFF = "/api/v1/attendance/days-off/";
export const STAFF_DAYS_OFF = "/api/v1/hr/staff-attendance/days-off/";

const NONE: DaysOff = { days: {}, week_offs: {} };

/** Monday = 0, as the server counts. */
export function weekdayOf(date: string): number {
  return (new Date(`${date}T00:00:00`).getDay() + 6) % 7;
}

export function weekOf(date: string): { from: string; to: string } {
  const monday = new Date(`${date}T00:00:00`);
  monday.setDate(monday.getDate() - weekdayOf(date));
  const sunday = new Date(monday);
  sunday.setDate(monday.getDate() + 6);
  return { from: toLocalISODate(monday), to: toLocalISODate(sunday) };
}

/** The day off a class or a staff role has: a holiday is for all, a weekly off only for those it applies to. */
export function dayOffFor(daysOff: DaysOff, date: string, key: string | number | null | undefined): DayOff | null {
  const day = daysOff.days[date];
  if (day?.kind === "holiday") return day;
  const offs = daysOff.week_offs[String(key)] ?? daysOff.week_offs.usual;
  if (!offs) return day ?? null;
  return offs.includes(weekdayOf(date)) ? { name: "Weekly off", kind: "weekly_off" } : null;
}

export function useDaysOff(url: string, date: string, classId?: number): DaysOff {
  const { from, to } = weekOf(date);
  const [daysOff, setDaysOff] = useState<DaysOff>(NONE);
  useEffect(() => {
    let current = true;
    const query = new URLSearchParams({ from, to, ...(classId ? { class_id: String(classId) } : {}) });
    apiRequestWithRefresh<DaysOff>(`${url}?${query}`, { method: "GET", silent401: true })
      .then((answer) => { if (current) setDaysOff(answer ?? NONE); })
      .catch(() => { if (current) setDaysOff(NONE); }); // the page still works; the server marks holidays itself
    return () => { current = false; };
  }, [url, from, to, classId]);
  return daysOff;
}
