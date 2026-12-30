// utils/attendanceHelpers.ts
import type { ClassInfo } from '../types';

/** What the usual short names stand for; other classes show their level. */
export const CLASS_SUB_LABELS: Record<string, string> = {
  'Nursery': 'Pre-Nursery / Nursery',
  'LKG':     'Lower Kindergarten',
  'UKG':     'Upper Kindergarten',
};

export function formatDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getWeekDates(centerDate: Date): Date[] {
  const day = centerDate.getDay();
  // Start from Monday
  const monday = new Date(centerDate);
  monday.setDate(centerDate.getDate() - ((day === 0 ? 7 : day) - 1));
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(monday);
    d.setDate(monday.getDate() + i);
    return d;
  });
}

export function ringColor(pct: number): string {
  if (pct >= 85) return '#4729F4';
  if (pct >= 70) return '#B4721B';
  return '#C2264E';
}

export function pctTextColor(pct: number): string {
  if (pct >= 85) return 'text-[#0A8C5A]';
  if (pct >= 70) return 'text-[#B4721B]';
  return 'text-[#C2264E]';
}

export function getToken(): string {
  if (typeof window === 'undefined') return '';
  return localStorage.getItem('school_erp_access_token') ?? '';
}

export function getRefreshToken(): string {
  if (typeof window === 'undefined') return '';
  return localStorage.getItem('school_erp_refresh_token') ?? '';
}

/** The same rule as the server: late came, a half day counts as half, holidays and unmarked students are left out. */
export function percentOf(present = 0, late = 0, halfDay = 0, absent = 0): number {
  const marked = present + late + halfDay + absent;
  return marked ? Math.round(((present + late + halfDay / 2) / marked) * 100) : 0;
}

/** For lists of register codes: P, L, F (half day), A, H. */
export function percentOfTypes(types: string[]): number {
  const count = (code: string) => types.filter((t) => t === code).length;
  return percentOf(count('P'), count('L'), count('F'), count('A'));
}

export function attendedPercent(students: { status: string }[]): number {
  const count = (status: string) => students.filter((s) => s.status === status).length;
  return percentOf(count('present'), count('late'), count('half_day'), count('absent'));
}
