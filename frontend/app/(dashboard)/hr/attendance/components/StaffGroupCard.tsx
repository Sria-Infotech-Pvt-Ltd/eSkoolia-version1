"use client";

import React, { useEffect, useState } from "react";
import { DayOffTag } from "@/components/attendance/DayOff";
import { joinDayNote, splitDayNote } from "@/lib/attendance-notes";
import type { DayOff } from "@/hooks/useDaysOff";
import type { Staff } from "@/types/hr";
import type { StaffGroup, StaffMark } from "../hooks/useHrAttendanceData";
import StaffViewNoteDialog from "./StaffViewNoteDialog";
import StaffAddNoteDialog from "./StaffAddNoteDialog";
import HrBulkActionBar from "./HrBulkActionBar";

/** What the page does with the people chosen on a card. Everything is saved at once. */
export interface StaffActions {
  absent: (people: Staff[]) => void;
  signIn: (people: Staff[]) => void;
  signOut: (people: Staff[]) => void;
  /** Everybody here who is not marked yet. */
  allHere: (people: Staff[]) => void;
  /** Takes the marks back, after asking. */
  clear: (people: Staff[], groupName?: string) => void;
  editReason: (member: Staff) => void;
  change: (member: Staff, patch: Partial<StaffMark>) => void;
  saved: () => void;
}

interface Props {
  group: StaffGroup;
  /** undefined until loaded */
  staff?: Staff[];
  marks: Record<number, StaffMark>;
  open: boolean;
  onToggle: () => void;
  load: (group: StaffGroup) => void;
  actions: StaffActions;
  saving: boolean;
  /** The staff the search and status filter leave. */
  visible: (member: Staff) => boolean;
  /** Why this person's day needs a reason, if it does. */
  reasonFor: (member: Staff) => "absent" | "late" | null;
  /** The leave type of an approved full-day leave. */
  leaveOf: (member: Staff) => string | undefined;
  isToday: boolean;
  /** The holiday or weekly off a staff member has on the selected date. */
  dayOffOf: (member: Staff) => DayOff | null;
}

const nameOf = (member: Staff) => member.full_name || member.first_name || member.staff_no;

const MARK_TAGS: Partial<Record<string, { label: string; className: string }>> = {
  L: { label: "On leave", className: "bg-[#EFF6FF] text-[#2563EB]" },
  F: { label: "Half day", className: "bg-[#FDF1DC] text-[#B4721B]" },
  H: { label: "Holiday", className: "bg-[#F1F1F5] text-[#6B6B7B]" },
};

function CountPill({ count, label, className }: { count: number; label: string; className: string }) {
  if (!count) return null;
  return <span className={`whitespace-nowrap flex-shrink-0 px-2 py-0.5 rounded-full text-[10px] font-bold ${className}`}>{count} {label}</span>;
}

function ringColor(pct: number) {
  if (pct === 0) return "#D8D8E4";
  if (pct >= 90) return "#0A8C5A";
  if (pct >= 75) return "#4729F4";
  if (pct >= 50) return "#B4721B";
  return "#C2264E";
}

function AttendanceRing({ pct, size = 38, strokeWidth = 3.5 }: { pct: number; size?: number; strokeWidth?: number }) {
  const r = size / 2 - strokeWidth;
  const c = 2 * Math.PI * r;
  const offset = c - (pct / 100) * c;
  return (
    <div className="relative flex-shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={{ transform: "rotate(-90deg)" }}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#F0F0F6" strokeWidth={strokeWidth} />
        {pct > 0 && <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={ringColor(pct)} strokeWidth={strokeWidth} strokeLinecap="round" strokeDasharray={c} strokeDashoffset={offset} />}
      </svg>
      <span className="absolute inset-0 flex items-center justify-center text-[9px] font-bold text-[#0B0B14]">{pct === 0 ? "—" : `${pct}%`}</span>
    </div>
  );
}

export default function StaffGroupCard({
  group, staff, marks, open, onToggle, load, actions, saving, visible, reasonFor, leaveOf, isToday, dayOffOf,
}: Props) {
  useEffect(() => {
    if (open && !staff) load(group);
  }, [open, staff, load, group]);

  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [addingNote, setAddingNote] = useState<Staff | null>(null);
  const [viewingNote, setViewingNote] = useState<Staff | null>(null);

  const members = staff ?? [];
  const shown = members.filter(visible);
  const chosen = shown.filter((member) => selected.has(member.id));
  const isIn = (member: Staff) => {
    const mark = marks[member.id];
    return !!mark?.sign_in_time && !mark.sign_out_time && mark.attendance_type !== "A";
  };
  const signedIn = members.filter(isIn);
  const pct = group.present_pct;

  /** The reason and the other notes of somebody's day. On leave, the leave type is the reason. */
  const noteOf = (member: Staff) => {
    const mark = marks[member.id];
    return splitDayNote(mark?.note, reasonFor(member) !== null || mark?.attendance_type === "L");
  };
  const saveNotes = (member: Staff, notes: { text: string }[]) =>
    actions.change(member, { note: joinDayNote(noteOf(member).reason, notes) });
  const viewed = viewingNote ? noteOf(viewingNote).notes : [];

  return (
    <div className={`bg-white rounded-xl border overflow-hidden transition-all mb-3 ${open ? 'border-[#E0DBFD] shadow-sm border-l-4 border-l-[#4729F4]' : 'border-[#E6E6EC]'}`}>
      <div onClick={onToggle} className={`flex items-center gap-3 px-5 py-3.5 cursor-pointer select-none transition-colors ${open ? 'bg-[#F8F6FF]' : 'hover:bg-[#FAFAFD]'}`}>
        <svg className={`w-4 h-4 text-[#9CA0AE] shrink-0 transition-transform duration-200 ${open ? 'rotate-90' : ''}`} fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24">
          <path d="m9 18 6-6-6-6" />
        </svg>
        <div className="flex flex-col shrink-0">
          <span className="text-[14px] font-bold text-[#3A3A4A]">{group.name}</span>
        </div>

        <div className="flex flex-wrap gap-1.5 ml-4 items-center">
          <span className="whitespace-nowrap flex-shrink-0 px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#FAFAFD] text-[#3A3A4A] border border-[#E6E6EC]">
            {group.total} staff
          </span>
          <CountPill count={group.present} label="present" className="bg-[#E4F6ED] text-[#0A8C5A]" />
          <CountPill count={group.absent} label="absent" className="bg-[#FCE8EE] text-[#C2264E]" />
          <CountPill count={group.leave} label="on leave" className="bg-[#EFF6FF] text-[#2563EB]" />
          <CountPill count={group.half_day} label="half day" className="bg-[#FDF1DC] text-[#B4721B]" />
          <CountPill count={group.unmarked} label="not marked" className="bg-[#F1F1F5] text-[#6B6B7B]" />
        </div>

        <div className="flex-1" />

        {/* Right group */}
        <div className="flex items-center gap-2.5 flex-shrink-0">
          <AttendanceRing pct={pct} />
          <div className="flex flex-col">
            <span className="text-[11px] font-bold" style={{ color: ringColor(pct) }}>{pct}%</span>
            <span className="text-[10px] text-[#9CA0AE]">{isToday ? "today" : "that day"}</span>
          </div>
        </div>
      </div>

      {open && (
        <div className="border-t border-[#F0F0F6]">
          {!staff ? (
            <div className="p-4 flex flex-col gap-2">
              <div className="h-10 bg-[#F0F0F5] animate-pulse rounded-lg" />
              <div className="h-10 bg-[#F0F0F5] animate-pulse rounded-lg opacity-80" />
            </div>
          ) : shown.length === 0 ? (
            <div className="py-6 text-center text-sm text-[#9B9BAD]">No staff found.</div>
          ) : (
            <>
              {chosen.length > 0 && (
                <HrBulkActionBar
                  count={chosen.length}
                  onClear={() => setSelected(new Set())}
                  onAbsentAll={() => actions.absent(chosen)}
                  onSignInAll={() => actions.signIn(chosen)}
                  onSignOutAll={() => actions.signOut(chosen)}
                />
              )}
              <div className="overflow-x-auto max-h-[380px] overflow-y-auto">
                <table className="w-full border-collapse" style={{ minWidth: 960 }}>
                <thead className="sticky top-0 z-10 bg-[#FAFAFD] border-b-[1.5px] border-[#EDEDF5]">
                  <tr>
                    <th className="px-3 py-2.5 text-left w-9">
                      <input
                        type="checkbox"
                        aria-label={`Select everyone in ${group.name}`}
                        onChange={(e) => setSelected(new Set(e.target.checked ? shown.map((s) => s.id) : []))}
                        checked={chosen.length === shown.length}
                        className="w-3.5 h-3.5 accent-[#4729F4]"
                      />
                    </th>
                    <th className="px-3 py-2.5 text-left text-[10px] font-bold uppercase tracking-wide text-[#9CA0AE] whitespace-nowrap min-w-[180px]">
                      Staff
                    </th>
                    <th className="px-3 py-2.5 text-center text-[10px] font-bold uppercase tracking-wide text-[#9CA0AE] whitespace-nowrap w-[70px]">
                      Staff No
                    </th>
                    <th className="px-3 py-2.5 text-center text-[10px] font-bold uppercase tracking-wide text-[#9CA0AE] whitespace-nowrap w-[80px]">
                      Absent
                    </th>
                    <th className="px-3 py-2.5 text-left text-[10px] font-bold uppercase tracking-wide text-[#9CA0AE] whitespace-nowrap min-w-[140px]">
                      Arrival
                    </th>
                    <th className="px-3 py-2.5 text-left text-[10px] font-bold uppercase tracking-wide text-[#9CA0AE] whitespace-nowrap min-w-[120px]">
                      Sign In
                    </th>
                    <th className="px-3 py-2.5 text-left text-[10px] font-bold uppercase tracking-wide text-[#9CA0AE] whitespace-nowrap min-w-[110px]">
                      Sign Out
                    </th>
                    <th className="px-3 py-2.5 text-center text-[10px] font-bold uppercase tracking-wide text-[#9CA0AE] whitespace-nowrap w-[70px]">
                      Lunch
                    </th>
                    <th className="px-3 py-2.5 text-center text-[10px] font-bold uppercase tracking-wide text-[#9CA0AE] whitespace-nowrap w-[60px]">
                      Notes
                    </th>
                    <th className="px-3 py-2.5 text-left text-[10px] font-bold uppercase tracking-wide text-[#9CA0AE] whitespace-nowrap min-w-[100px]">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((s) => {
                    const mk = marks[s.id] ?? {};
                    const isAbsent = mk.attendance_type === "A";
                    const hasActiveSignIn = isIn(s);
                    const signedIn = !!mk.sign_in_time;
                    const statusDotClass = hasActiveSignIn ? 'bg-[#0A8C5A]' : 'bg-[#9CA0AE]';
                    const isSelected = selected.has(s.id);
                    const kind = reasonFor(s);
                    const { reason, notes } = noteOf(s);
                    const leave = leaveOf(s);
                    const tag = MARK_TAGS[mk.attendance_type ?? (leave ? "L" : "")];

                    return (
                      <tr key={s.id} className={`group border-b border-[#F4F4F8] transition-colors hover:bg-[#FAFAFD] ${isSelected ? 'bg-[#F4F2FF] border-l-[3px] border-l-[#4729F4]' : 'border-l-[3px] border-l-transparent'}`}>
                        {/* Checkbox */}
                        <td className="px-3 py-2.5 whitespace-nowrap w-9">
                          <input
                            type="checkbox"
                            checked={isSelected}
                            aria-label={`Select ${nameOf(s)}`}
                            onChange={(e) => setSelected((before) => {
                              const next = new Set(before);
                              if (e.target.checked) next.add(s.id);
                              else next.delete(s.id);
                              return next;
                            })}
                            className="w-3.5 h-3.5 accent-[#4729F4]"
                          />
                        </td>

                        {/* Staff */}
                        <td className="px-3 py-2.5 whitespace-nowrap min-w-[180px] max-w-[220px]">
                          <div className="flex items-center gap-2.5">
                            <div className="relative flex-shrink-0">
                              <div className="w-8 h-8 rounded-full bg-[#E0DBFD] flex items-center justify-center text-[10px] font-bold text-[#4729F4]">
                                {(s.first_name?.[0] || "") + (s.last_name?.[0] || "")}
                              </div>
                              <span className={`absolute bottom-0 right-0 w-2 h-2 rounded-full border-2 border-white ${statusDotClass}`} />
                            </div>
                            <div className="min-w-0 flex flex-col">
                              <span className="text-[12px] font-semibold text-[#0B0B14] truncate max-w-[140px]">
                                {nameOf(s)}
                              </span>
                              {dayOffOf(s) && <span className="mt-0.5 flex"><DayOffTag off={dayOffOf(s)} /></span>}
                              {(tag || reason || kind) && (
                                <div className="flex items-center gap-1 flex-wrap mt-0.5">
                                  {tag && (
                                    <span className={`text-[9px] font-bold px-1.5 py-px rounded whitespace-nowrap ${tag.className}`}>
                                      {tag.label}{tag === MARK_TAGS.L && leave ? ` · ${leave}` : ""}
                                    </span>
                                  )}
                                  {kind === "late" && <span className="text-[9px] font-bold text-[#7A4A0F] bg-[#FDE9C8] px-1.5 py-px rounded whitespace-nowrap">Late</span>}
                                  {kind && (
                                    <button
                                      type="button"
                                      onClick={() => actions.editReason(s)}
                                      title={reason ? `${reason} (click to change)` : undefined}
                                      className={`text-[9px] font-bold px-1.5 py-px rounded truncate max-w-[130px] cursor-pointer ${reason
                                        ? "text-[#B4721B] bg-[#FDF1DC] border-none hover:bg-[#FBE5BF]"
                                        : "text-[#C2264E] bg-white border border-dashed border-[#C2264E]/50 hover:bg-[#FCE8EE]"}`}
                                    >
                                      {reason ?? "Add reason"}
                                    </button>
                                  )}
                                  {!kind && reason && reason !== leave && (
                                    <span title={reason} className="text-[9px] font-bold text-[#B4721B] bg-[#FDF1DC] px-1.5 py-px rounded truncate max-w-[130px]">{reason}</span>
                                  )}
                                </div>
                              )}
                            </div>
                          </div>
                        </td>

                        {/* Staff No */}
                        <td className="px-3 py-2.5 whitespace-nowrap w-[70px] text-center text-[12px] font-medium text-[#5A5E70]">
                          {s.staff_no || '—'}
                        </td>

                        {/* Absent toggle */}
                        <td className="px-3 py-2.5 whitespace-nowrap w-[80px] text-center">
                          <button
                            onClick={() => (isAbsent ? actions.clear([s]) : actions.absent([s]))}
                            role="switch"
                            aria-checked={isAbsent}
                            aria-label={`${nameOf(s)} absent`}
                            disabled={hasActiveSignIn}
                            className="relative w-8 h-[18px] rounded-full border-none transition-colors disabled:opacity-40 disabled:cursor-not-allowed enabled:cursor-pointer"
                            style={{ backgroundColor: isAbsent ? '#C2264E' : '#E6E6EC' }}
                          >
                            <span className="absolute top-[2px] w-[14px] h-[14px] bg-white rounded-full transition-transform duration-200" style={{ left: isAbsent ? '18px' : '2px' }} />
                          </button>
                        </td>

                        {/* Arrival */}
                        <td className="px-3 py-2.5 whitespace-nowrap min-w-[140px]">
                          {mk.arrival_time ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-[#F4F4F8] text-[#3A3A4A]">
                              {mk.arrival_time.slice(0, 5)}
                            </span>
                          ) : (
                            <span className="text-[#9CA0AE] text-[12px]">—</span>
                          )}
                        </td>

                        {/* Sign In */}
                        <td className="px-3 py-2.5 whitespace-nowrap min-w-[120px]">
                          {mk.sign_in_time ? (
                            <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold ${hasActiveSignIn ? 'bg-[#E4F6ED] text-[#0A8C5A]' : 'bg-[#F4F4F8] text-[#3A3A4A]'}`}>
                              {mk.sign_in_time.slice(0, 5)}
                            </span>
                          ) : !isToday ? (
                            <span className="text-[#9CA0AE] text-[12px]">—</span>
                          ) : (
                            <button
                              onClick={() => actions.signIn([s])}
                              disabled={isAbsent}
                              className="bg-[#4729F4] text-white h-[28px] px-3 rounded-lg text-[11px] font-bold border-none transition-colors disabled:opacity-40 disabled:cursor-not-allowed enabled:cursor-pointer enabled:hover:bg-[#3a21d4]"
                            >
                              Sign in
                            </button>
                          )}
                        </td>

                        {/* Sign Out */}
                        <td className="px-3 py-2.5 whitespace-nowrap min-w-[110px]">
                          {mk.sign_out_time ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#F4F4F8] text-[#3A3A4A] text-[11px] font-semibold">
                              {mk.sign_out_time.slice(0, 5)}
                            </span>
                          ) : signedIn && isToday ? (
                            <button
                              onClick={() => actions.signOut([s])}
                              className="bg-[#F4F4F8] text-[#3A3A4A] h-[28px] px-3 rounded-lg text-[11px] font-bold border border-[#E6E6EC] cursor-pointer hover:bg-[#E6E6EC] transition-colors"
                            >
                              Sign out
                            </button>
                          ) : (
                            <span className="text-[#9CA0AE] text-[12px]">—</span>
                          )}
                        </td>

                        {/* Lunch toggle */}
                        <td className="px-3 py-2.5 whitespace-nowrap w-[70px] text-center">
                          <button
                            onClick={() => actions.change(s, { lunch: !mk.lunch })}
                            role="switch"
                            aria-checked={!!mk.lunch}
                            aria-label={`${nameOf(s)} lunch`}
                            disabled={!signedIn}
                            className="relative w-8 h-[18px] rounded-full border-none transition-colors disabled:opacity-40 disabled:cursor-not-allowed enabled:cursor-pointer inline-block align-middle"
                            style={{ backgroundColor: mk.lunch ? '#4729F4' : '#E6E6EC' }}
                          >
                            <span className="absolute top-[2px] w-[14px] h-[14px] bg-white rounded-full transition-transform duration-200" style={{ left: mk.lunch ? '18px' : '2px' }} />
                          </button>
                        </td>

                        {/* Notes count */}
                        <td className="px-3 py-2.5 whitespace-nowrap w-[60px] text-center">
                          {notes.length > 0 ? (
                            <span className="inline-flex items-center justify-center bg-[#4729F4] text-white text-[9px] font-bold w-5 h-5 rounded-full">
                              {notes.length}
                            </span>
                          ) : (
                            <span className="text-[#9CA0AE] text-[12px]">—</span>
                          )}
                        </td>

                        {/* Actions */}
                        <td className="px-3 py-2.5 whitespace-nowrap w-[100px]">
                          <div className="flex items-center gap-1">
                            {notes.length > 0 && (
                              <button
                                onClick={() => setViewingNote(s)}
                                title="View note"
                                className="w-6 h-6 rounded-md border-none cursor-pointer bg-[#E6E6EC] text-[#6B6B7B] flex items-center justify-center hover:bg-[#E4F6ED] hover:text-[#0A8C5A] transition-colors"
                              >
                                <svg className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24">
                                  <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                                  <circle cx={12} cy={12} r={3} />
                                </svg>
                              </button>
                            )}
                            <button
                              onClick={() => setAddingNote(s)}
                              disabled={!mk.attendance_type}
                              title={mk.attendance_type ? "Add note" : "Mark attendance first, then add a note"}
                              className="w-6 h-6 rounded-md border-none cursor-pointer bg-[#E6E6EC] text-[#6B6B7B] flex items-center justify-center hover:bg-[#EEEBFF] hover:text-[#4729F4] transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                            >
                              <svg className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                                <path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7" />
                                <path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z" />
                              </svg>
                            </button>
                            {notes.length > 0 && (
                              <button
                                onClick={() => saveNotes(s, notes.slice(0, -1))}
                                title="Delete the last note"
                                className="w-6 h-6 rounded-md border-none cursor-pointer bg-[#E6E6EC] text-[#6B6B7B] flex items-center justify-center hover:bg-[#FCE8EE] hover:text-[#C2264E] transition-colors"
                              >
                                <svg className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                                  <polyline points="3 6 5 6 21 6" />
                                  <path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6" />
                                  <path d="M10 11v6M14 11v6" />
                                  <path d="M9 6V4h6v2" />
                                </svg>
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            </>
          )}

          <div className="px-5 py-2.5 border-t border-[#F1F1F5] bg-[#FAFAFD] flex items-center justify-between flex-wrap gap-2">
            <div className="flex gap-2.5 flex-wrap items-center">
              <div className="flex items-center gap-1 text-[11px] font-medium text-[#3A3A4A]">
                <span className="w-1.5 h-1.5 rounded-full bg-[#0A8C5A] flex-shrink-0" />
                {group.present} present
              </div>
              <div className="flex items-center gap-1 text-[11px] font-medium text-[#3A3A4A]">
                <span className="w-1.5 h-1.5 rounded-full bg-[#C2264E] flex-shrink-0" />
                {group.absent} absent
              </div>
            </div>

            <div className="flex items-center gap-2 flex-shrink-0">
              <button
                onClick={() => actions.allHere(shown)}
                title="Marks everyone present who is not marked yet"
                className="bg-[#E4F6ED] text-[#0A8C5A] h-8 px-3 text-[11px] font-semibold rounded-lg border border-[#0A8C5A]/20 cursor-pointer hover:bg-[#c8edd8] transition-colors"
              >
                ✓ All Marked
              </button>

              {signedIn.length > 0 && isToday && (
                <button
                  onClick={() => actions.signOut(signedIn)}
                  className="bg-[#F4F4F8] text-[#3A3A4A] h-8 px-3 text-[11px] font-semibold rounded-lg border border-[#E6E6EC] cursor-pointer hover:bg-[#E6E6EC] transition-colors"
                >
                  Sign Out All ({signedIn.length})
                </button>
              )}

              <span className="flex items-center gap-1 text-[11px] text-[#9CA0AE]">
                <span className="w-1.5 h-1.5 bg-[#0A8C5A] rounded-full animate-pulse inline-block" />
                {saving ? "Saving…" : "All changes saved"}
              </span>

              <button
                onClick={() => actions.clear(members, group.name)}
                title="Takes back every mark of this group on this day"
                className="bg-white border border-[#E6E6EC] h-8 px-3 text-[11px] font-semibold text-[#3A3A4A] rounded-lg cursor-pointer hover:bg-[#F4F4F8] transition-colors"
              >
                Reset
              </button>

              <button
                onClick={actions.saved}
                disabled={saving}
                className="bg-[#4729F4] text-white h-8 px-4 text-[11px] font-semibold rounded-lg border-none cursor-pointer hover:bg-[#3a21d4] transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
              >
                Save Attendance
              </button>
            </div>
          </div>
        </div>
      )}

      {addingNote && (
        <StaffAddNoteDialog
          staff={addingNote}
          onSave={(text) => {
            saveNotes(addingNote, [...noteOf(addingNote).notes, { text }]);
            setAddingNote(null);
          }}
          onClose={() => setAddingNote(null)}
        />
      )}

      {viewingNote && (
        <StaffViewNoteDialog
          staff={viewingNote}
          notes={viewed.map((note) => note.text)}
          onEditNote={(index, text) => saveNotes(viewingNote, viewed.map((note, i) => (i === index ? { text } : note)))}
          onDeleteNote={(index) => {
            saveNotes(viewingNote, viewed.filter((_, i) => i !== index));
            if (viewed.length === 1) setViewingNote(null);
          }}
          onClose={() => setViewingNote(null)}
        />
      )}
    </div>
  );
}
