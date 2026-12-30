'use client';
import { LiveNumber } from "@/components/common/LiveNumber";
import { useState, useEffect } from 'react';
import { PageHeader } from '@/components/PageHeader';
import { Users, UserCheck, CreditCard, UserPlus, TrendingUp, AlertCircle, BookOpen, Clock } from 'lucide-react';
import { getAccessToken } from '@/lib/auth';
import { API_BASE_URL } from '@/lib/api';
import { usePermissions } from '@/hooks/usePermissions';
import { SchoolOverview } from '@/components/dashboard/SchoolOverview';

interface KPIData {
  total_students?: number;
  attendance_today?: string;
  fees_collected_mtd?: string;
  open_admissions?: number;
  total_staff?: number;
  library_books?: number;
  pending_homework?: number;
  exams_this_week?: number;
}

function KPICard({ label, value, delta, icon: Icon, ic, bg }: {
  label: string; value: string; delta: string;
  icon: React.ElementType; ic: string; bg: string;
}) {
  return (
    <div className="erp-live" style={{
      background: '#fff', border: '1px solid var(--bd)',
      borderRadius: 14, padding: '18px 20px', display: 'flex', flexDirection: 'column', gap: 4
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
        <div style={{ width: 30, height: 30, borderRadius: 9, background: bg, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
          <Icon size={15} color={ic} strokeWidth={1.5} />
        </div>
        <span style={{ fontSize: 10, fontWeight: 600, color: 'var(--ink-3)', textTransform: 'uppercase', letterSpacing: '0.07em' }}>{label}</span>
      </div>
      <span style={{ fontSize: 28, fontWeight: 700, color: 'var(--ink-1)', lineHeight: 1.2 }}><LiveNumber value={value} /></span>
      <span style={{ fontSize: 11, color: 'var(--ink-3)' }}>{delta}</span>
    </div>
  );
}

function SkeletonCard() {
  return (
    <div style={{ background: '#fff', border: '1px solid var(--bd)', borderRadius: 14, padding: '18px 20px' }}>
      <div style={{ width: '60%', height: 10, background: '#f0f0f0', borderRadius: 4, marginBottom: 12 }} />
      <div style={{ width: '40%', height: 28, background: '#f0f0f0', borderRadius: 4, marginBottom: 8 }} />
      <div style={{ width: '70%', height: 10, background: '#f0f0f0', borderRadius: 4 }} />
    </div>
  );
}

export default function DashboardPage() {
  const [kpi, setKpi] = useState<KPIData | null>(null);
  const [loading, setLoading] = useState(true);
  const { me, can } = usePermissions();
  const allowed = can('dashboard.view');

  useEffect(() => {
    if (!me) return;
    if (!allowed) { setLoading(false); return; }
    const fetchKPIs = async () => {
      try {
        const token = getAccessToken();
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 10000);
        const res = await fetch(`${API_BASE_URL}/api/v1/dashboard/kpis/`, {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
          signal: controller.signal,
        });
        clearTimeout(timer);
        if (res.ok) {
          const data = await res.json();
          setKpi(data);
        }
      } catch { /* graceful fallback — show '—' values */ }
      finally { setLoading(false); }
    };
    void fetchKPIs();
  }, [me, allowed]);

  const cards = [
    { label: 'Total Students', value: kpi?.total_students != null ? kpi.total_students.toLocaleString() : '—', delta: 'active students', icon: Users, ic: '#B42318', bg: '#FEF3F2' },
    { label: "Today's Attendance", value: kpi?.attendance_today ?? '—', delta: 'of marked students attended', icon: UserCheck, ic: '#B45309', bg: '#FFFBEB' },
    { label: 'Fees Collected MTD', value: kpi?.fees_collected_mtd ?? '—', delta: 'received this month', icon: CreditCard, ic: '#0E7490', bg: '#ECFEFF' },
    { label: 'Open Admissions', value: kpi?.open_admissions != null ? String(kpi.open_admissions) : '—', delta: 'awaiting review', icon: UserPlus, ic: '#047857', bg: '#ECFDF5' },
    { label: 'Total Staff', value: kpi?.total_staff != null ? String(kpi.total_staff) : '—', delta: 'active staff members', icon: TrendingUp, ic: '#7C3AED', bg: '#F5F3FF' },
    { label: 'Library Books', value: kpi?.library_books != null ? kpi.library_books.toLocaleString() : '—', delta: 'in collection', icon: BookOpen, ic: '#BE185D', bg: '#FDF2F8' },
    { label: 'Pending Homework', value: kpi?.pending_homework != null ? String(kpi.pending_homework) : '—', delta: 'to be evaluated', icon: AlertCircle, ic: '#C2410C', bg: '#FFF7ED' },
    { label: 'Exams This Week', value: kpi?.exams_this_week != null ? String(kpi.exams_this_week) : '—', delta: 'scheduled', icon: Clock, ic: '#A21CAF', bg: '#FDF4FF' },
  ].filter((card) => card.label !== 'Fees Collected MTD' || kpi?.fees_collected_mtd != null);

  return (
    <div className="erp-frame erp-frame--solo">
      <PageHeader
        module={{ name: 'Dashboard', path: '/dashboard' }}
        title="School"
        titleAccent="Overview"
        description="Live KPIs and key metrics across all school operations"
      />
      <div>
        {/* KPI Grid */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 14, marginBottom: 32 }}>
          {loading ? Array(8).fill(0).map((_, i) => <SkeletonCard key={i} />) : allowed && cards.map(c => <KPICard key={c.label} {...c} />)}
        </div>

        {allowed && <SchoolOverview />}

        {/* Quick links section */}
        <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink-3)', textTransform: 'uppercase', letterSpacing: '0.08em', marginBottom: 12 }}>
          Quick Actions
        </div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          {[
            { label: 'Mark Attendance', path: '/attendance/student', permission: 'student_info.student_attendance.add', color: '#B45309', bg: '#FFFBEB' },
            { label: 'Collect Fees', path: '/fees/collection', permission: 'fees.fees_collection.add', color: '#0E7490', bg: '#ECFEFF' },
            { label: 'Add Student', path: '/students/add', permission: 'student_info.add_student.add', color: '#B42318', bg: '#FEF3F2' },
            { label: 'Exam Schedule', path: '/exams/schedule', permission: 'examination.exam_schedule', color: '#A21CAF', bg: '#FDF4FF' },
            { label: 'Library Issues', path: '/library/issue-desk', permission: 'library.book_issues', color: '#BE185D', bg: '#FDF2F8' },
          ].filter(a => can(a.permission)).map(a => (
            <a key={a.path} href={a.path} style={{
              padding: '8px 16px', borderRadius: 20, border: `1px solid ${a.color}22`,
              background: a.bg, color: a.color, fontSize: 13, fontWeight: 500,
              textDecoration: 'none', transition: 'opacity 0.15s',
            }}
            onMouseEnter={e => ((e.currentTarget as HTMLAnchorElement).style.opacity = '0.8')}
            onMouseLeave={e => ((e.currentTarget as HTMLAnchorElement).style.opacity = '1')}>
              {a.label}
            </a>
          ))}
        </div>
      </div>
    </div>
  );
}

