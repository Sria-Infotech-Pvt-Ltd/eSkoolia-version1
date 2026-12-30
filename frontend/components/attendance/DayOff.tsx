"use client";
import { CalendarOff } from "lucide-react";
import type { DayOff } from "@/hooks/useDaysOff";

/** Says why a day is off, and what happens to marks made on it. */
export function DayOffBanner({ date, off, who }: { date: string; off: DayOff | null; who: "students" | "staff" }) {
  if (!off) return null;
  const day = new Date(`${date}T00:00:00`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  return (
    <div role="status" className="flex items-center gap-2.5 px-4 py-3 mb-4 rounded-xl bg-[#FFF7ED] border border-[#FDBA74] text-[13px] text-[#9A3412]">
      <CalendarOff size={16} className="flex-shrink-0" />
      {off.kind === "holiday" ? (
        <span>
          <strong>{day}</strong> is a holiday for {who} (<strong>{off.name}</strong>). Attendance is not needed; anyone marked on this day is saved as Holiday.
        </span>
      ) : (
        <span>
          <strong>{day}</strong> is a weekly off for {who}. Attendance is not needed. Mark it only if the school is open for a special working day.
        </span>
      )}
    </div>
  );
}

/** Colours of a day off in the date bar, unless it is the selected day. */
export function dayOffChip(off: DayOff | undefined, isSelected: boolean): string {
  if (!off || isSelected) return "";
  return off.kind === "holiday" ? "!bg-[#FFF7ED] !text-[#9A3412] !border-[#FDBA74]" : "opacity-50";
}

/** The day's label in the date bar: "Fri · Holiday", "Sun · Off". */
export function dayLabel(weekday: string, isToday: boolean, off?: DayOff): string {
  const label = isToday ? "Today" : weekday;
  return off ? `${label} · ${off.kind === "holiday" ? "Holiday" : "Off"}` : label;
}

export function DayOffTag({ off }: { off: DayOff | null }) {
  if (!off) return null;
  return (
    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#FFF7ED] text-[#9A3412] whitespace-nowrap">
      {off.kind === "holiday" ? `Holiday: ${off.name}` : off.name}
    </span>
  );
}
