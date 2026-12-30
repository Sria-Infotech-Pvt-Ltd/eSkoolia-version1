'use client';
import Link from 'next/link';
import { StickyNote, Pin, ChevronRight } from 'lucide-react';
import { OPEN_ALL_NOTES, noteLook, pageName, useNotes } from '@/lib/notes';

export function PinnedNotes() {
  const notes = useNotes().notes.filter(n => n.pinned && !n.archived).slice(0, 3);

  if (notes.length === 0) return null;

  return (
    <div style={{ background: '#fff', border: '1px solid var(--bd)', borderRadius: 16, padding: 14, boxShadow: 'var(--sh-1)' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 10 }}>
        <Pin size={13} color="var(--note-yellow-line)" strokeWidth={2} />
        <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--ink-1)' }}>Pinned Notes</span>
        <button type="button" onClick={() => window.dispatchEvent(new Event(OPEN_ALL_NOTES))} style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 2, fontSize: 11, color: 'var(--pu)', background: 'none', border: 'none', padding: 0, cursor: 'pointer' }}>
          All <ChevronRight size={11} />
        </button>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
        {notes.map(n => {
          const nc = noteLook(n.color);
          return (
            <Link key={n.key} href={n.route} style={{ textDecoration: 'none' }}>
              <div style={{
                background: nc.bg, border: `1px solid color-mix(in srgb, ${nc.line} 19%, transparent)`,
                borderLeft: `3px solid ${nc.line}`,
                borderRadius: 8, padding: '8px 10px',
                transition: 'opacity 0.15s',
              }}
                onMouseEnter={e => (e.currentTarget.style.opacity = '0.85')}
                onMouseLeave={e => (e.currentTarget.style.opacity = '1')}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 5, marginBottom: 3 }}>
                  <StickyNote size={9} color={nc.line} strokeWidth={2} />
                  <span style={{ fontSize: 9.5, color: nc.line, fontWeight: 600 }}>{pageName(n.route)}</span>
                </div>
                <p style={{ margin: 0, fontSize: 11.5, color: 'var(--ink-1)', lineHeight: 1.4, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                  {n.text}
                </p>
              </div>
            </Link>
          );
        })}
      </div>
    </div>
  );
}
