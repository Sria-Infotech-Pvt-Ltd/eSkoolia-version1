"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { saveStaffAttendanceBulk } from "@/hooks/useHrApi";
import type { StaffAttCode, StaffAttendanceMark, StaffDailySummary, StaffGroupCounts } from "@/hooks/useHrApi";
import { apiRequestWithRefresh } from "@/lib/api-auth";
import type { PaginatedHR, Staff } from "@/types/hr";

export interface StaffMark {
  attendance_type?: StaffAttCode;
  arrival_time?: string | null;
  sign_in_time?: string | null;
  sign_out_time?: string | null;
  lunch?: boolean;
  note?: string;
}

/** One change: new values for a staff member's day, or null to take the mark back. */
export type StaffChange = [staffId: number, patch: Partial<StaffMark> | null];
export type GroupBy = "position" | "department";

export interface StaffGroup extends StaffGroupCounts {
  /** What asks the server for exactly these people. */
  query: string;
}

const message = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);

/**
 * One day of staff attendance. Every change is saved at once, one after the other; what the server
 * refuses goes back to what it was, so the page never shows a mark that is not stored.
 */
export function useHrAttendanceData(date: string, groupBy: GroupBy, onProblem: (text: string) => void) {
  const [summary, setSummary] = useState<StaffDailySummary | null>(null);
  const [staffByGroup, setStaffByGroup] = useState<Record<string, Staff[]>>({});
  const [marks, setMarks] = useState<Record<number, StaffMark>>({});
  const [saving, setSaving] = useState(false);
  const current = useRef({ date, marks });
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const waiting = useRef(0);
  const saves = useRef(0);
  const asked = useRef(new Set<string>());
  const problem = useRef(onProblem);
  problem.current = onProblem;

  const put = useCallback((next: Record<number, StaffMark>) => {
    current.current.marks = next;
    setMarks(next);
  }, []);

  const refreshSummary = useCallback(async () => {
    const day = current.current.date;
    try {
      const answer = await apiRequestWithRefresh<StaffDailySummary>(`/api/v1/hr/staff-attendance/daily-summary/?date=${day}`, { method: "GET" });
      if (current.current.date === day) setSummary(answer);
    } catch (e) {
      problem.current(message(e, "The day's numbers could not be loaded."));
    }
  }, []);

  // Another day starts empty.
  useEffect(() => {
    current.current = { date, marks: {} };
    asked.current.clear();
    setMarks({});
    setStaffByGroup({});
    setSummary(null);
    void refreshSummary();
  }, [date, refreshSummary]);

  const groups = useMemo<StaffGroup[]>(() => {
    const rows = (groupBy === "position" ? summary?.positions : summary?.departments) ?? [];
    return rows.map((row) => ({
      ...row,
      key: `${groupBy}:${row.key}`,
      query: `${groupBy === "position" ? "position" : "in_department"}=${encodeURIComponent(row.key)}`,
    }));
  }, [summary, groupBy]);

  const loadGroup = useCallback(async (group: StaffGroup) => {
    if (asked.current.has(group.key)) return;
    asked.current.add(group.key);
    const day = current.current.date;
    try {
      const ask = () => Promise.all([
        apiRequestWithRefresh<PaginatedHR<Staff>>(`/api/v1/hr/staff/?${group.query}&page_size=1000&status=active`, { method: "GET" }),
        apiRequestWithRefresh<PaginatedHR<StaffMark & { staff: number }>>(
          `/api/v1/hr/staff-attendance/?attendance_date=${day}&${group.query}&page_size=1000`, { method: "GET" }),
      ]);
      // Somebody may be marked while this loads; then ask again, so the newer mark is not lost from the page.
      let seen = -1;
      let answer: Awaited<ReturnType<typeof ask>>;
      do {
        seen = saves.current;
        await queue.current;
        answer = await ask();
      } while (seen !== saves.current && current.current.date === day);
      const [staff, records] = answer;
      if (current.current.date !== day) return;
      const found: Record<number, StaffMark> = {};
      for (const { staff: id, attendance_type, arrival_time, sign_in_time, sign_out_time, lunch, note } of records.results ?? []) {
        found[id] = { attendance_type, arrival_time, sign_in_time, sign_out_time, lunch, note };
      }
      const others = { ...current.current.marks };
      for (const member of staff.results ?? []) delete others[member.id];
      put({ ...others, ...found });
      setStaffByGroup((all) => ({ ...all, [group.key]: staff.results ?? [] }));
    } catch (e) {
      asked.current.delete(group.key);
      if (current.current.date !== day) return;
      setStaffByGroup((all) => ({ ...all, [group.key]: all[group.key] ?? [] }));
      problem.current(message(e, `${group.name} could not be loaded.`));
    }
  }, [put]);

  /** Shows the changes and saves them. Resolves to whether the server took them. */
  const save = useCallback((changes: StaffChange[]): Promise<boolean> => {
    if (changes.length === 0) return Promise.resolve(true);
    const day = current.current.date;
    const before = current.current.marks;
    const next = { ...before };
    const rows: StaffAttendanceMark[] = changes.map(([id, patch]) => {
      if (patch === null) {
        delete next[id];
        return { staff: id, attendance_date: day, clear: true };
      }
      const mark = { ...before[id], ...patch };
      next[id] = mark;
      return {
        staff: id, attendance_date: day, attendance_type: mark.attendance_type ?? "P", note: mark.note ?? "",
        arrival_time: mark.arrival_time ?? null, sign_in_time: mark.sign_in_time ?? null,
        sign_out_time: mark.sign_out_time ?? null, lunch: !!mark.lunch,
      };
    });
    put(next);
    waiting.current += 1;
    saves.current += 1;
    setSaving(true);

    const send = async () => {
      let taken = true;
      try {
        const answer = await saveStaffAttendanceBulk(rows);
        if (current.current.date === day) {
          const stored = { ...current.current.marks };
          for (const row of answer.rows) {
            // Only where nothing newer is on screen. An absence on approved leave comes back as leave.
            if (stored[row.staff] === next[row.staff]) stored[row.staff] = { ...stored[row.staff], attendance_type: row.attendance_type, note: row.note };
          }
          put(stored);
        }
      } catch (e) {
        taken = false;
        if (current.current.date === day) {
          const back = { ...current.current.marks };
          for (const [id] of changes) {
            if (before[id]) back[id] = before[id];
            else delete back[id];
          }
          put(back);
        }
        problem.current(message(e, "This could not be saved. Please try again."));
      }
      waiting.current -= 1;
      if (waiting.current === 0) {
        setSaving(false);
        void refreshSummary();
      }
      return taken;
    };
    const result = queue.current.then(send);
    queue.current = result;
    return result;
  }, [put, refreshSummary]);

  /** Everything again from the server, for example after an import. */
  const reload = useCallback(() => {
    asked.current.clear();
    setStaffByGroup({});
    put({});
    void refreshSummary();
  }, [put, refreshSummary]);

  return { summary, groups, staffByGroup, marks, saving, loadGroup, save, reload, settled: () => queue.current };
}
