'use client';

/** Staff with approved leave today and who stands in for them, from the leave requests. */
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertCircle, CheckCircle2, UserMinus } from 'lucide-react';
import { apiRequestWithRefresh } from '@/lib/api-auth';
import { toLocalISODate } from '@/lib/local-date';
import type { StaffDailySummary } from '@/hooks/useHrApi';
import { usePermissions } from '@/hooks/usePermissions';

interface Away { id: number; name: string; designation: string; leave_type: string; half_day: string; to_date: string; substitute: string }

const GROUPS = 5;

/** Today's staff attendance by position; the smaller groups together as "Other staff". */
function StaffByPosition() {
  const [groups, setGroups] = useState<StaffDailySummary['positions']>([]);

  useEffect(() => {
    apiRequestWithRefresh<StaffDailySummary>(`/api/v1/hr/staff-attendance/daily-summary/?date=${toLocalISODate()}`, { cache: 'no-store', silent401: true })
      .then((r) => setGroups(r.positions)).catch(() => setGroups([]));
  }, []);

  if (groups.length === 0) return null;
  const rest = groups.length > GROUPS + 1 ? groups.slice(GROUPS) : [];
  const add = (field: 'total' | 'present' | 'absent' | 'leave' | 'half_day' | 'unmarked') => rest.reduce((sum, group) => sum + group[field], 0);
  const rows = rest.length === 0 ? groups : [...groups.slice(0, GROUPS), {
    key: 'rest', name: 'Other staff', total: add('total'), present: add('present'), absent: add('absent'), leave: add('leave'), half_day: add('half_day'), unmarked: add('unmarked'),
  }];
  return (
    <div style={{ borderTop: '1px solid var(--bd)', marginTop: 6, paddingTop: 8 }}>
      <Link href="/hr/attendance" style={{ fontSize: 10, fontWeight: 700, color: 'var(--ink-3)', textTransform: 'uppercase', letterSpacing: '0.06em', textDecoration: 'none' }}>
        Staff attendance today
      </Link>
      {rows.map((g) => (
        <div key={g.key} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, padding: '5px 0', fontSize: 12, color: 'var(--ink-1)' }}>
          <span>{g.name}</span>
          <span style={{ textAlign: 'right' }}>
            <strong>{g.present}/{g.total}</strong> <span style={{ fontSize: 10.5, color: 'var(--ink-3)' }}>
              {[g.absent && `${g.absent} absent`, g.leave && `${g.leave} on leave`, g.half_day && `${g.half_day} half day`, g.unmarked && `${g.unmarked} not marked`].filter(Boolean).join(', ') || 'all present'}
            </span>
          </span>
        </div>
      ))}
    </div>
  );
}

export function StaffLeave() {
  const { can } = usePermissions();
  const [rows, setRows] = useState<Away[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    apiRequestWithRefresh<{ results: Away[] }>('/api/v1/hr/on-leave-today/', { cache: 'no-store', silent401: true })
      .then((r) => setRows(r.results)).catch(() => setFailed(true));
  }, []);

  const today = toLocalISODate();
  return (
    <section aria-label="Staff on leave today" style={{ background: 'var(--bg-1)', border: '1px solid var(--bd)', borderRadius: 16, padding: 14, boxShadow: 'var(--sh-1)' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
        <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 10, fontWeight: 700, color: 'var(--ink-3)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
          <UserMinus size={13} color="var(--pu)" /> Staff Leave Today{rows?.length ? ` (${rows.length})` : ''}
        </span>
        <Link href="/hr/leave" style={{ fontSize: 11, fontWeight: 600, color: 'var(--pu)', textDecoration: 'none' }}>Open leave</Link>
      </div>
      {!rows && <div style={{ fontSize: 12, color: 'var(--ink-3)', padding: '8px 0' }}>{failed ? 'Could not load the leave list.' : 'Loading…'}</div>}
      {rows?.length === 0 && <div style={{ textAlign: 'center', padding: '10px 0', fontSize: 12, color: 'var(--ink-3)' }}>No staff on leave today</div>}
      {rows?.map((r) => (
        <div key={r.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, padding: '8px 0', borderTop: '1px solid var(--bd)', fontSize: 12, color: 'var(--ink-1)' }}>
          <span>
            <strong>{r.name}</strong>
            <span style={{ display: 'block', fontSize: 10.5, color: 'var(--ink-3)' }}>
              {[r.designation, r.leave_type, r.half_day && `${r.half_day} only`, r.to_date > today && `until ${r.to_date.split('-').reverse().join('/')}`].filter(Boolean).join(' · ')}
            </span>
          </span>
          <span style={{ display: 'flex', alignItems: 'center', gap: 3, fontSize: 10.5, color: r.substitute ? 'var(--ok)' : 'var(--danger)', textAlign: 'right' }}>
            {r.substitute ? <CheckCircle2 size={11} /> : <AlertCircle size={11} />}{r.substitute || 'No substitute'}
          </span>
        </div>
      ))}
      {can('human_resource.staff_attendance.view') && <StaffByPosition />}
    </section>
  );
}
