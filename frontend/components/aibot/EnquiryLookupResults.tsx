'use client';
import { useRouter } from 'next/navigation';
import { ExternalLink, Phone, Calendar, Star } from 'lucide-react';

/* ─── Types ─── */
export interface EnquiryResult {
  id: number;
  student_name: string;
  parent_name: string;
  phone: string;
  email: string;
  address: string;
  description: string;
  class_applied: string;
  status: string;
  query_date: string | null;
  follow_up_date: string | null;
  next_follow_up_date: string | null;
  assigned: string;
  source_name: string;
  lead_score: number;
  documents_status: string;
  last_contacted_at?: string;
  note: string;
  no_of_child: number;
  family_id?: number;
  sibling_ids?: number[];
}

/* ─── Helpers ─── */
const STATUS_CONFIG: Record<string, { label: string; bg: string; ink: string }> = {
  new:        { label: 'New',       bg: '#DBEAFE', ink: '#1D4ED8' },
  contacted:  { label: 'Contacted', bg: '#FEF3C7', ink: '#D97706' },
  visited:    { label: 'Visited',   bg: '#EDE9FE', ink: '#7C3AED' },
  applied:    { label: 'Applied',   bg: '#D1FAE5', ink: '#059669' },
  enrolled:   { label: 'Enrolled',  bg: '#DCFCE7', ink: '#16A34A' },
  waitlisted: { label: 'Waitlist',  bg: '#FEF9C3', ink: '#A16207' },
  cold:       { label: 'Cold',      bg: '#F3F4F6', ink: '#6B7280' },
};

const PASTEL = [
  { bg: '#EEEAFF', ink: '#6D4AFF' }, { bg: '#FEE2E2', ink: '#E0463A' },
  { bg: '#D1FAE5', ink: '#059669' }, { bg: '#FEF3C7', ink: '#D97706' },
  { bg: '#DBEAFE', ink: '#3B82F6' }, { bg: '#FCE7F3', ink: '#DB2777' },
];

function getInitials(name: string) {
  const w = name.trim().split(/\s+/);
  if (w.length === 1) return (w[0][0] ?? '?').toUpperCase();
  return `${w[0][0]}${w[w.length - 1][0]}`.toUpperCase();
}

function fmt(date: string | null | undefined) {
  if (!date) return '—';
  return new Date(date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

/* ─── Component ─── */
interface Props {
  enquiries: EnquiryResult[];
  query: string;
  onViewReport: (e: EnquiryResult) => void;
}

export function EnquiryLookupResults({ enquiries, query, onViewReport }: Props) {
  const router = useRouter();

  if (enquiries.length === 0) {
    return (
      <div style={{ padding: '12px 0', textAlign: 'center' }}>
        <div style={{ fontSize: 22, marginBottom: 6 }}>🔍</div>
        <div style={{ fontSize: 12.5, color: 'var(--ink-2)' }}>
          No enquiries found for &quot;{query}&quot;
        </div>
        <div style={{ fontSize: 11, color: 'var(--ink-3)', marginTop: 3 }}>
          Try a parent name, student name or phone number
        </div>
        <button
          onClick={() => router.push('/admissions/command-center')}
          style={{
            marginTop: 8, fontSize: 11, fontWeight: 600, color: 'var(--pu)',
            background: 'var(--pu-soft)', border: 'none', borderRadius: 7,
            padding: '4px 12px', cursor: 'pointer',
          }}
        >
          Open Admissions →
        </button>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
      <div style={{ fontSize: 11.5, color: 'var(--ink-2)', marginBottom: 2 }}>
        Found <strong>{enquiries.length}</strong> enquir{enquiries.length > 1 ? 'ies' : 'y'} matching &quot;{query}&quot;
      </div>

      {enquiries.map((e, i) => {
        const p = PASTEL[i % PASTEL.length];
        const sc = STATUS_CONFIG[e.status] ?? STATUS_CONFIG.new;
        const scoreColor = e.lead_score >= 75 ? '#16A34A' : e.lead_score >= 50 ? '#D97706' : '#DC2626';

        return (
          <div
            key={e.id}
            style={{
              padding: '9px 10px', border: '1px solid var(--bd)', borderRadius: 10,
              background: 'var(--bg-0)', transition: 'border-color 0.15s, box-shadow 0.15s',
            }}
            onMouseEnter={ev => {
              ev.currentTarget.style.borderColor = 'rgba(109,74,255,0.3)';
              ev.currentTarget.style.boxShadow = '0 2px 8px -2px rgba(15,18,34,0.08)';
            }}
            onMouseLeave={ev => {
              ev.currentTarget.style.borderColor = 'var(--bd)';
              ev.currentTarget.style.boxShadow = 'none';
            }}
          >
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 9 }}>
              {/* Avatar */}
              <div style={{
                width: 36, height: 36, borderRadius: 9, background: p.bg,
                flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center',
              }}>
                <span style={{ fontSize: 12, fontWeight: 700, color: p.ink }}>{getInitials(e.student_name)}</span>
              </div>

              {/* Info */}
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--ink-1)' }}>{e.student_name}</span>
                  <span style={{
                    fontSize: 10, fontWeight: 600, color: sc.ink, background: sc.bg,
                    padding: '1px 7px', borderRadius: 10,
                  }}>{sc.label}</span>
                  {e.sibling_ids && e.sibling_ids.length > 0 && (
                    <span style={{
                      fontSize: 10, color: '#7C3AED', background: '#EDE9FE',
                      padding: '1px 6px', borderRadius: 10,
                    }}>+{e.sibling_ids.length} sibling</span>
                  )}
                </div>
                <div style={{ fontSize: 11, color: 'var(--ink-2)', marginTop: 2 }}>
                  🎓 {e.class_applied} &nbsp;·&nbsp; 👤 {e.parent_name}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 3 }}>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
                    <Phone size={9} strokeWidth={2} color="var(--ink-3)" />
                    <span style={{ fontSize: 10.5, color: 'var(--ink-3)' }}>{e.phone}</span>
                  </span>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
                    <Calendar size={9} strokeWidth={2} color="var(--ink-3)" />
                    <span style={{ fontSize: 10.5, color: 'var(--ink-3)' }}>{fmt(e.query_date)}</span>
                  </span>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
                    <Star size={9} strokeWidth={2} color={scoreColor} />
                    <span style={{ fontSize: 10.5, color: scoreColor, fontWeight: 600 }}>{e.lead_score}</span>
                  </span>
                </div>
              </div>

              {/* Actions */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4, flexShrink: 0 }}>
                <button
                  onClick={() => router.push(`/admissions/command-center?inquiry=${e.id}`)}
                  style={{
                    fontSize: 10.5, fontWeight: 600, color: 'var(--pu)',
                    background: 'var(--pu-soft)', border: 'none', borderRadius: 7,
                    padding: '4px 8px', cursor: 'pointer',
                    display: 'flex', alignItems: 'center', gap: 3,
                  }}
                >
                  <ExternalLink size={9} strokeWidth={2.5} /> View
                </button>
                <button
                  onClick={() => onViewReport(e)}
                  style={{
                    fontSize: 10.5, fontWeight: 600, color: '#059669',
                    background: '#D1FAE5', border: 'none', borderRadius: 7,
                    padding: '4px 8px', cursor: 'pointer',
                  }}
                >
                  📋 Report
                </button>
              </div>
            </div>
          </div>
        );
      })}

      <button
        onClick={() => router.push('/admissions/command-center')}
        style={{
          fontSize: 11, color: 'var(--pu)', background: 'none', border: 'none',
          cursor: 'pointer', textAlign: 'center', marginTop: 2, fontWeight: 600,
        }}
      >
        Open full admissions →
      </button>
    </div>
  );
}
