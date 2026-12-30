"use client";

/** Attendance of one student or staff member: year summary, month calendar and the days that need attention. */
import { Fragment, useEffect, useState } from "react";
import { toLocalISODate } from "@/lib/local-date";

type Kind = 'P' | 'A' | 'L' | 'F' | 'H';
export type AttendanceRow = { id: number; attendance_date: string; attendance_type: Kind; notes?: string };

const ATT_MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const LOOK: Record<Kind, { bg: string; color: string; dot: string }> = {
  P: { bg: '#f0fdf4', color: '#16a34a', dot: '#22c55e' },
  A: { bg: '#fef2f2', color: '#dc2626', dot: '#ef4444' },
  L: { bg: '#fffbeb', color: '#d97706', dot: '#f59e0b' },
  F: { bg: '#f0f9ff', color: '#0284c7', dot: '#38bdf8' },
  H: { bg: '#f5f3ff', color: '#7c3aed', dot: '#c4b5fd' },
};
const kinds: Kind[] = ['P', 'A', 'L', 'F', 'H'];

export const currentYear = () => { const now = new Date(); return now.getMonth() >= 5 ? now.getFullYear() : now.getFullYear() - 1; };
const count = (rows: AttendanceRow[], kind: Kind) => rows.filter(r => r.attendance_type === kind).length;

/** The same rule as the server (attendance/rates.py). A late student attended; staff "L" is leave. -1 when nothing was marked. */
export function attendedPercent(rows: AttendanceRow[], who: 'student' | 'staff'): number {
  const marked = rows.length - count(rows, 'H');
  if (!marked) return -1;
  const attended = count(rows, 'P') + (who === 'student' ? count(rows, 'L') : 0) + count(rows, 'F') / 2;
  return Math.round((attended / marked) * 100);
}

function AccordionHeader({ title, open, onToggle, badge }: { title: string; open: boolean; onToggle: () => void; badge?: string }) {
  return (
    <button type="button" onClick={onToggle} style={{
      width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between',
      background: open ? '#f5f3ff' : '#f8f9ff', border: '1px solid', borderColor: open ? '#c4b5fd' : '#eceef6',
      borderRadius: open ? '10px 10px 0 0' : 10, padding: '10px 14px', cursor: 'pointer',
      transition: 'background 0.2s', userSelect: 'none',
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={{ fontSize: 13, fontWeight: 700, color: open ? '#4f39f6' : '#374151' }}>{title}</span>
        {badge && <span style={{ fontSize: 10, background: open ? '#ede9fe' : '#e5e7eb', color: open ? '#5b21b6' : '#6b7280', borderRadius: 20, padding: '1px 7px', fontWeight: 700 }}>{badge}</span>}
      </div>
      <span style={{ fontSize: 14, color: open ? '#4f39f6' : '#9ca3af', transform: open ? 'rotate(180deg)' : 'none', transition: 'transform 0.2s', lineHeight: 1 }}>▾</span>
    </button>
  );
}

/** `load` fetches the rows between two dates. Give the component a `key` per person. */
export function AttendanceHistory({ who, load }: { who: 'student' | 'staff'; load: (from: string, to: string) => Promise<AttendanceRow[]> }) {
  const names: Record<Kind, string> = { P: 'Present', A: 'Absent', L: who === 'staff' ? 'Leave' : 'Late', F: 'Half day', H: 'Holiday' };
  const [year, setYear] = useState(currentYear); // 2026 means June 2026 to May 2027
  const [rows, setRows] = useState<AttendanceRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [attViewYear, setAttViewYear] = useState(() => new Date().getFullYear());
  const [attViewMonth, setAttViewMonth] = useState(() => new Date().getMonth());
  const [attOpenOverall, setAttOpenOverall] = useState(true);
  const [attOpenCalendar, setAttOpenCalendar] = useState(false);
  const [attOpenIncidents, setAttOpenIncidents] = useState(false);

  useEffect(() => {
    let stale = false;
    setLoading(true);
    setError("");
    load(`${year}-06-01`, `${year + 1}-05-31`)
      .then(list => { if (!stale) setRows(list); })
      .catch(() => { if (!stale) { setRows([]); setError("Could not load the attendance."); } })
      .finally(() => { if (!stale) setLoading(false); });
    return () => { stale = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [year]);

  const tiles = (list: AttendanceRow[]) => (['P', 'A', 'L', 'F'] as Kind[]).map(k => ({ label: names[k], count: count(list, k), color: LOOK[k].color, bg: LOOK[k].bg, border: `${LOOK[k].dot}60` }));
  const inMonth = (key: string) => rows.filter(r => r.attendance_date.startsWith(key));
  const month = (key: string) => {
    const [y, m] = key.split('-').map(Number);
    const recs = inMonth(key);
    return { key, year: y, label: ATT_MONTH_NAMES[m - 1], pct: attendedPercent(recs, who), total: recs.length - count(recs, 'H') };
  };

  const today = toLocalISODate(new Date());
  const attMap: Record<string, Kind> = Object.fromEntries(rows.map(r => [r.attendance_date, r.attendance_type]));
  const daysInMonth = new Date(attViewYear, attViewMonth + 1, 0).getDate();
  const startOffset = (new Date(attViewYear, attViewMonth, 1).getDay() + 6) % 7;
  const monthRecs = inMonth(`${attViewYear}-${String(attViewMonth + 1).padStart(2, '0')}`);
  const canGoNext = new Date(attViewYear, attViewMonth + 1, 1) <= new Date();
  const total = rows.length - count(rows, 'H');
  const pct = attendedPercent(rows, who);
  const acYearLabel = `${year}-${String(year + 1).slice(-2)}`;
  const monthData = Array.from({ length: 12 }, (_, i) => {
    const mo = (5 + i) % 12;
    const key = `${mo >= 5 ? year : year + 1}-${String(mo + 1).padStart(2, '0')}`;
    return { ...month(key), isFuture: key > today.slice(0, 7) };
  });
  const allMonthData = Array.from(new Set(rows.map(r => r.attendance_date.slice(0, 7)))).sort().map(month);
  const incidentMonths = allMonthData
    .map(md => ({ ...md, incidents: inMonth(md.key).filter(r => 'ALF'.includes(r.attendance_type)).sort((a, b) => b.attendance_date.localeCompare(a.attendance_date)) }))
    .filter(md => md.incidents.length > 0)
    .reverse();

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {loading ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, paddingTop: 8 }}>
          <div style={{ height: 80, borderRadius: 12, background: 'linear-gradient(90deg,#e2e8f0 0%,#f1f5f9 40%,#e2e8f0 80%)', animation: 'inspireShimmer 1.4s linear infinite' }} />
          <div style={{ height: 60, borderRadius: 10, background: 'linear-gradient(90deg,#e2e8f0 0%,#f1f5f9 40%,#e2e8f0 80%)', animation: 'inspireShimmer 1.4s linear infinite' }} />
          <div style={{ height: 180, borderRadius: 10, background: 'linear-gradient(90deg,#e2e8f0 0%,#f1f5f9 40%,#e2e8f0 80%)', animation: 'inspireShimmer 1.4s linear infinite' }} />
          <p style={{ textAlign: 'center', fontSize: 12, color: '#9ca3af', margin: 0 }}>Loading attendance data…</p>
        </div>
      ) : error ? (
        <div style={{ textAlign: 'center', padding: '24px 12px' }}>
          <div style={{ fontSize: 32, marginBottom: 8 }}>⚠️</div>
          <p style={{ margin: 0, fontSize: 13, color: '#b91c1c', fontWeight: 600 }}>{error}</p>
          <p style={{ margin: '4px 0 0', fontSize: 12, color: '#9ca3af' }}>Close this window and open it again to retry.</p>
        </div>
      ) : (
        <>
          {/* ════ ACCORDION A: Overview & Trends ════ */}
          <div style={{ borderRadius: 10, overflow: 'hidden', boxShadow: attOpenOverall ? '0 2px 8px rgba(79,57,246,0.08)' : 'none' }}>
            {/* Academic year switcher row */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, marginBottom: 2 }}>
              <button type="button" onClick={() => { setYear(y => y - 1); }}
                style={{ background: '#f3f4f6', border: '1px solid #d1d5db', borderRadius: 6, padding: '2px 8px', cursor: 'pointer', fontSize: 13, color: '#374151', lineHeight: 1.5 }}>‹</button>
              <span style={{ fontSize: 13, fontWeight: 700, color: '#374151', minWidth: 60, textAlign: 'center' }}>{acYearLabel}</span>
              <button type="button"
                onClick={() => {
                  const currAcStart = currentYear();
                  if (year < currAcStart) { setYear(y => y + 1); }
                }}
                disabled={currentYear() <= year}
                style={{ background: '#f3f4f6', border: '1px solid #d1d5db', borderRadius: 6, padding: '2px 8px', cursor: 'pointer', fontSize: 13, color: '#374151', lineHeight: 1.5, opacity: currentYear() <= year ? 0.4 : 1 }}>›</button>
            </div>
            <AccordionHeader title="Overview & Trends" open={attOpenOverall} onToggle={() => { setAttOpenOverall(o => !o); setAttOpenCalendar(false); setAttOpenIncidents(false); }} badge={pct >= 0 ? `${pct}%` : undefined} />
            {attOpenOverall && (
              <div style={{ border: '1px solid #c4b5fd', borderTop: 'none', borderRadius: '0 0 10px 10px', background: '#fff', padding: 12, display: 'flex', flexDirection: 'column', gap: 12 }}>
                {total > 0 ? (
                  <>
                    {/* Professional attendance summary card */}
                    <div style={{ background: '#f8f9ff', border: '1px solid #e0e4f2', borderRadius: 12, padding: '14px 16px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
                        <div>
                          <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#9ca3af', marginBottom: 2 }}>Overall Attendance</div>
                          <div style={{ fontSize: 22, fontWeight: 800, color: pct >= 90 ? '#16a34a' : pct >= 75 ? '#d97706' : '#dc2626', lineHeight: 1 }}>{pct}%</div>
                          <div style={{ fontSize: 10, color: '#9ca3af', marginTop: 3 }}>{total} school days recorded</div>
                        </div>
                        <div style={{ position: 'relative', width: 54, height: 54, flexShrink: 0 }}>
                          <svg width="54" height="54" viewBox="0 0 54 54">
                            <circle cx="27" cy="27" r="22" fill="none" stroke="#e5e7eb" strokeWidth="5" />
                            <circle cx="27" cy="27" r="22" fill="none"
                              stroke={pct >= 90 ? '#22c55e' : pct >= 75 ? '#f59e0b' : '#ef4444'}
                              strokeWidth="5" strokeLinecap="round"
                              strokeDasharray={`${2 * Math.PI * 22}`}
                              strokeDashoffset={`${2 * Math.PI * 22 * (1 - pct / 100)}`}
                              transform="rotate(-90 27 27)" style={{ transition: 'stroke-dashoffset 0.6s ease' }} />
                          </svg>
                          <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800, fontSize: 11, color: pct >= 90 ? '#16a34a' : pct >= 75 ? '#d97706' : '#dc2626' }}>{pct}%</div>
                        </div>
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: 6 }}>
                        {tiles(rows).map(s => (
                          <div key={s.label} style={{ background: s.bg, border: `1px solid ${s.border}`, borderRadius: 8, padding: '6px 8px', textAlign: 'center' }}>
                            <div style={{ fontWeight: 800, fontSize: 16, color: s.color, lineHeight: 1 }}>{s.count}</div>
                            <div style={{ fontSize: 10, color: s.color, fontWeight: 600, marginTop: 2, opacity: 0.85 }}>{s.label}</div>
                          </div>
                        ))}
                      </div>
                    </div>
                    {/* Academic year bar chart */}
                    {monthData.some(m => m.pct >= 0) && (
                      <div style={{ background: '#f8f9ff', border: '1px solid #eceef6', borderRadius: 10, padding: '10px 12px' }}>
                        <div style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#747896', marginBottom: 8 }}>Academic Year {acYearLabel} · click to navigate</div>
                        <div style={{ display: 'flex', gap: 2, alignItems: 'flex-end', height: 56 }}>
                          {monthData.map(md => {
                            const barH = md.pct >= 0 ? Math.max(4, md.pct * 0.42) : 4;
                            const barColor = md.isFuture ? '#f3f4f6' : md.pct < 0 ? '#e5e7eb' : md.pct >= 90 ? '#22c55e' : md.pct >= 75 ? '#f59e0b' : '#ef4444';
                            const isActive = md.key === `${attViewYear}-${String(attViewMonth + 1).padStart(2, '0')}`;
                            return (
                              <div key={md.key} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2, cursor: md.isFuture ? 'default' : 'pointer' }}
                                onClick={() => { if (!md.isFuture) { const [y, mo] = md.key.split('-').map(Number); setAttViewYear(y); setAttViewMonth(mo - 1); setAttOpenCalendar(true); setAttOpenOverall(false); setAttOpenIncidents(false); } }}>
                                <div style={{ fontSize: 8, color: isActive ? '#4f39f6' : '#9ca3af', fontWeight: isActive ? 800 : 600, minHeight: 12 }}>{!md.isFuture && md.pct >= 0 ? `${md.pct}%` : ''}</div>
                                <div style={{ width: '100%', background: barColor, borderRadius: '3px 3px 0 0', height: md.isFuture ? 3 : barH, outline: isActive ? '2px solid #4f39f6' : 'none', transition: 'height 0.4s ease' }} />
                                <div style={{ fontSize: 8, color: isActive ? '#4f39f6' : '#9ca3af', fontWeight: isActive ? 700 : 400 }}>{md.label}</div>
                              </div>
                            );
                          })}
                        </div>
                        <div style={{ marginTop: 8, display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'center' }}>
                          {[{ color: '#22c55e', label: '≥90%' }, { color: '#f59e0b', label: '75–89%' }, { color: '#ef4444', label: '<75%' }, { color: '#e5e7eb', label: 'No data' }].map(l => (
                            <div key={l.label} style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
                              <div style={{ width: 8, height: 8, borderRadius: 2, background: l.color }} />
                              <span style={{ fontSize: 9, color: '#6b7280' }}>{l.label}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                    {/* Per-month summary table */}
                    {allMonthData.length > 0 && (
                      <div style={{ background: '#f8f9ff', border: '1px solid #eceef6', borderRadius: 10, overflow: 'hidden' }}>
                        <div style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#747896', padding: '8px 12px', borderBottom: '1px solid #eceef6' }}>Month-wise Summary</div>
                        <div style={{ display: 'grid', gridTemplateColumns: 'auto 1fr auto auto', fontSize: 11, color: '#374151' }}>
                          {allMonthData.slice().reverse().map((md) => {
                            const pctColor = md.pct < 0 ? '#9ca3af' : md.pct >= 90 ? '#16a34a' : md.pct >= 75 ? '#d97706' : '#dc2626';
                            return (
                              <Fragment key={md.key}>
                                <div style={{ padding: '6px 12px', borderBottom: '1px solid #f1f5f9', fontWeight: 600, whiteSpace: 'nowrap' }}>{md.label} {md.year}</div>
                                <div style={{ padding: '6px 4px', borderBottom: '1px solid #f1f5f9' }}>
                                  <div style={{ height: 6, borderRadius: 3, background: '#e5e7eb', overflow: 'hidden' }}>
                                    {md.pct >= 0 && <div style={{ height: '100%', width: `${md.pct}%`, background: pctColor, borderRadius: 3, transition: 'width 0.4s' }} />}
                                  </div>
                                </div>
                                <div style={{ padding: '6px 8px', borderBottom: '1px solid #f1f5f9', fontWeight: 700, color: pctColor, textAlign: 'right', whiteSpace: 'nowrap' }}>{md.pct >= 0 ? `${md.pct}%` : '—'}</div>
                                <div style={{ padding: '6px 12px', borderBottom: '1px solid #f1f5f9', color: '#9ca3af', textAlign: 'right', fontSize: 10 }}>{md.total}d</div>
                              </Fragment>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </>
                ) : (
                  <div style={{ textAlign: 'center', padding: '24px 12px', color: '#9ca3af' }}>
                    <div style={{ fontSize: 36, marginBottom: 8 }}>📅</div>
                    <p style={{ margin: 0, fontWeight: 600, color: '#6b7280', fontSize: 13 }}>No attendance records found</p>
                    <p style={{ margin: '4px 0 0', fontSize: 12 }}>Records will appear once attendance is marked in the system.</p>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* ════ ACCORDION B: Monthly Calendar ════ */}
          <div style={{ borderRadius: 10, overflow: 'hidden', boxShadow: attOpenCalendar ? '0 2px 8px rgba(79,57,246,0.08)' : 'none' }}>
            <AccordionHeader title="Monthly Calendar" open={attOpenCalendar} onToggle={() => { setAttOpenCalendar(o => !o); setAttOpenOverall(false); setAttOpenIncidents(false); }} badge={`${ATT_MONTH_NAMES[attViewMonth]} ${attViewYear}`} />
            {attOpenCalendar && (
              <div style={{ border: '1px solid #c4b5fd', borderTop: 'none', borderRadius: '0 0 10px 10px', background: '#fff', overflow: 'hidden' }}>
                {/* Nav header */}
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '9px 14px', background: '#f8f9ff', borderBottom: '1px solid #eceef6' }}>
                  <button type="button" onClick={() => { const d = new Date(attViewYear, attViewMonth - 1, 1); setAttViewYear(d.getFullYear()); setAttViewMonth(d.getMonth()); }} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#4f39f6', fontSize: 18, lineHeight: 1, padding: '0 2px' }}>‹</button>
                  <div style={{ fontWeight: 700, fontSize: 13, color: '#1a1d33' }}>{ATT_MONTH_NAMES[attViewMonth]} {attViewYear}</div>
                  <button type="button" onClick={() => { const d = new Date(attViewYear, attViewMonth + 1, 1); setAttViewYear(d.getFullYear()); setAttViewMonth(d.getMonth()); }} disabled={!canGoNext} style={{ background: 'none', border: 'none', cursor: canGoNext ? 'pointer' : 'default', color: '#4f39f6', fontSize: 18, lineHeight: 1, padding: '0 2px', opacity: canGoNext ? 1 : 0.25 }}>›</button>
                </div>
                {/* Month mini-stats */}
                {monthRecs.length > 0 && (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', borderBottom: '1px solid #eceef6' }}>
                    {tiles(monthRecs).map((s, idx) => (
                      <div key={s.label} style={{ textAlign: 'center', padding: '7px 4px', background: s.bg, borderRight: idx < 3 ? '1px solid #eceef6' : 'none' }}>
                        <div style={{ fontWeight: 800, fontSize: 15, color: s.color, lineHeight: 1 }}>{s.count}</div>
                        <div style={{ fontSize: 10, color: s.color, opacity: 0.8, fontWeight: 600, marginTop: 2 }}>{s.label}</div>
                      </div>
                    ))}
                  </div>
                )}
                {/* Calendar grid */}
                <div style={{ padding: '10px 8px 12px' }}>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7,1fr)', gap: 2, marginBottom: 4 }}>
                    {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => (
                      <div key={i} style={{ textAlign: 'center', fontSize: 10, fontWeight: 700, color: i === 6 ? '#dc2626' : i === 5 ? '#9ca3af' : '#9ca3af', padding: '2px 0' }}>{d}</div>
                    ))}
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7,1fr)', gap: 2 }}>
                    {Array(startOffset).fill(null).map((_, i) => <div key={`e${i}`} />)}
                    {Array(daysInMonth).fill(null).map((_, i) => {
                      const day = i + 1;
                      const dateStr = `${attViewYear}-${String(attViewMonth + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
                      const st = attMap[dateStr];
                      const sc = st ? LOOK[st] : null;
                      const isToday = dateStr === today;
                      const isFuture = dateStr > today;
                      const colIdx = (startOffset + i) % 7;
                      const isSunday = colIdx === 6;
                      const isSaturday = colIdx === 5;
                      const isWeekend = isSaturday || isSunday;
                      return (
                        <div key={day} title={`${dateStr}${st ? ` — ${names[st]}` : ''}`} style={{
                          aspectRatio: '1', display: 'flex', alignItems: 'center', justifyContent: 'center',
                          borderRadius: 5, fontSize: 10, fontWeight: isToday ? 800 : 500,
                          background: isToday ? '#4f39f6' : sc ? sc.bg : isFuture ? 'transparent' : isWeekend ? '#fafafa' : '#f3f4f6',
                          color: isToday ? '#fff' : sc ? sc.color : isFuture ? '#d1d5db' : isSunday ? '#dc2626' : isSaturday ? '#9ca3af' : '#9ca3af',
                          border: isToday ? '2px solid #4f39f6' : sc ? `1px solid ${sc.dot}50` : isSunday && !isFuture ? '1px solid #fecaca' : '1px solid transparent',
                        }}>{day}</div>
                      );
                    })}
                  </div>
                  <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap', justifyContent: 'center' }}>
                    {[...kinds.map(k => ({ color: LOOK[k].dot, bg: LOOK[k].bg, label: names[k] })), { color: '#9ca3af', bg: '#f3f4f6', label: 'No data' }].map(l => (
                      <div key={l.label} style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
                        <div style={{ width: 10, height: 10, borderRadius: 3, background: l.bg, border: `1px solid ${l.color}60` }} />
                        <span style={{ fontSize: 9, color: '#6b7280' }}>{l.label}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* ════ ACCORDION C: Leave & Incident Log ════ */}
          <div style={{ borderRadius: 10, overflow: 'hidden', boxShadow: attOpenIncidents ? '0 2px 8px rgba(79,57,246,0.08)' : 'none' }}>
            <AccordionHeader title={who === 'staff' ? 'Leave & Absence Log' : 'Absence & Late Log'} open={attOpenIncidents} onToggle={() => { setAttOpenIncidents(o => !o); setAttOpenOverall(false); setAttOpenCalendar(false); }} badge={incidentMonths.reduce((s, m) => s + m.incidents.length, 0) > 0 ? String(incidentMonths.reduce((s, m) => s + m.incidents.length, 0)) : undefined} />
            {attOpenIncidents && (
              <div style={{ border: '1px solid #c4b5fd', borderTop: 'none', borderRadius: '0 0 10px 10px', background: '#fff', padding: 12, display: 'flex', flexDirection: 'column', gap: 12 }}>
                <p style={{ margin: 0, fontSize: 11, color: '#6b7280' }}>{who === 'staff' ? 'Absences, leave and half days' : 'Absences, late arrivals and half days'} in {acYearLabel}.</p>
                {incidentMonths.length === 0 ? (
                  <div style={{ textAlign: 'center', padding: '20px 12px' }}>
                    <div style={{ fontSize: 30, marginBottom: 6 }}>🌟</div>
                    <p style={{ margin: 0, fontWeight: 600, color: '#16a34a', fontSize: 13 }}>{total > 0 ? 'Perfect record this year!' : 'Nothing recorded yet'}</p>
                    <p style={{ margin: '4px 0 0', fontSize: 12, color: '#9ca3af' }}>No absences or incidents recorded for the academic year.</p>
                  </div>
                ) : incidentMonths.map(md => (
                  <div key={md.key}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                      <div style={{ flex: 1, height: 1, background: '#e5e7eb' }} />
                      <span style={{ fontSize: 10, fontWeight: 700, color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.05em', whiteSpace: 'nowrap' }}>{md.label} {md.year} · {md.incidents.length} record{md.incidents.length !== 1 ? 's' : ''}</span>
                      <div style={{ flex: 1, height: 1, background: '#e5e7eb' }} />
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                      {md.incidents.map(rec => {
                        const st = rec.attendance_type;
                        const c = LOOK[st];
                        const icon = st === 'A' ? '❌' : st === 'F' ? '🌓' : who === 'staff' ? '📋' : '⏰';
                        const label = names[st];
                        return (
                          <div key={rec.id} style={{ display: 'flex', alignItems: 'flex-start', gap: 8, background: c.bg, border: `1px solid ${c.dot}35`, borderRadius: 8, padding: '7px 10px' }}>
                            <span style={{ fontSize: 13, flexShrink: 0, marginTop: 1 }}>{icon}</span>
                            <div style={{ flex: 1, minWidth: 0 }}>
                              <div style={{ fontSize: 12, fontWeight: 700, color: c.color }}>{label}</div>
                              {rec.notes && <div style={{ fontSize: 11, color: '#6b7280', marginTop: 2, lineHeight: 1.4 }}>{rec.notes}</div>}
                            </div>
                            <div style={{ fontSize: 11, color: '#9ca3af', whiteSpace: 'nowrap', flexShrink: 0, paddingTop: 1 }}>{rec.attendance_date.split('-').reverse().join('/')}</div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
