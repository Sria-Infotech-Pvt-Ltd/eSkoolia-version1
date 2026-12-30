'use client';
import { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { X, Search, StickyNote, Pin, Archive, ArchiveRestore, ArrowRight, Trash2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { NOTE_COLORS, NOTE_LABELS, changeNote, deleteNote, loadNotes, noteLook, pageName, useNotes, type Note } from '@/lib/notes';

function timeAgo(iso: string) {
  const diff = Date.now() - new Date(iso).getTime();
  const m = Math.floor(diff / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

export function AllNotes({ open, onClose }: { open: boolean; onClose: () => void }) {
  const router = useRouter();
  const { notes, ready, failed } = useNotes();
  const [searchQ, setSearchQ] = useState('');
  const [filterColor, setFilterColor] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);

  const [sure, setSure] = useState<string | null>(null);

  useEffect(() => { if (open) void loadNotes(); setSure(null); }, [open]);

  // Keyboard close
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', h);
    return () => document.removeEventListener('keydown', h);
  }, [open, onClose]);

  if (!open) return null;

  const filtered = notes.filter(n => {
    if (n.archived !== showArchived) return false;
    if (filterColor && n.color !== filterColor) return false;
    if (searchQ) {
      const q = searchQ.toLowerCase();
      return n.text.toLowerCase().includes(q) || pageName(n.route).toLowerCase().includes(q);
    }
    return true;
  });

  function goToNote(note: Note) {
    onClose();
    router.push(note.route || '/');
  }

  // Drawn over the whole page, not inside the top bar it is opened from.
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="All notes"
      style={{ position: 'fixed', inset: 0, background: 'rgba(15,18,34,0.55)', zIndex: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16, backdropFilter: 'blur(4px)' }}
      onClick={onClose}
    >
      <div
        style={{ background: '#fff', borderRadius: 20, width: '100%', maxWidth: 900, maxHeight: '88vh', display: 'flex', flexDirection: 'column', overflow: 'hidden', boxShadow: '0 32px 80px -16px rgba(14,16,32,0.28)' }}
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div style={{ padding: '18px 22px 14px', borderBottom: '1px solid var(--bd)', display: 'flex', alignItems: 'center', gap: 12, flexShrink: 0 }}>
          <StickyNote size={18} color="var(--pu)" strokeWidth={2} />
          <span style={{ fontSize: 16, fontWeight: 700, color: 'var(--ink-1)', flex: 1 }}>All Notes</span>
          <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>Alt+Shift+N</span>
          <button onClick={onClose} style={{ background: 'var(--bg-2)', border: 'none', borderRadius: 8, width: 30, height: 30, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <X size={14} color="var(--ink-2)" />
          </button>
        </div>

        {/* Filters */}
        <div style={{ padding: '10px 22px', borderBottom: '1px solid var(--bd)', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', flexShrink: 0, background: 'var(--bg-1)' }}>
          {/* Search */}
          <div style={{ position: 'relative', flex: 1, minWidth: 180 }}>
            <Search size={13} color="var(--ink-3)" strokeWidth={2} style={{ position: 'absolute', left: 9, top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }} />
            <input
              value={searchQ}
              onChange={e => setSearchQ(e.target.value)}
              placeholder="Search notes…"
              autoFocus
              style={{ width: '100%', height: 32, paddingLeft: 28, paddingRight: 10, border: '1px solid var(--bd)', borderRadius: 8, fontSize: 12.5, color: 'var(--ink-1)', background: 'var(--bg-0)', boxSizing: 'border-box', outline: 'none' }}
            />
          </div>
          {/* Color filters */}
          <div style={{ display: 'flex', gap: 5, alignItems: 'center' }}>
            <span style={{ fontSize: 11, color: 'var(--ink-3)', fontWeight: 600 }}>Color</span>
            {NOTE_COLORS.map(c => (
              <button
                key={c}
                type="button"
                title={NOTE_LABELS[c]}
                aria-label={`Only ${NOTE_LABELS[c]}`}
                aria-pressed={filterColor === c}
                onClick={() => setFilterColor(filterColor === c ? null : c)}
                style={{ width: 20, height: 20, borderRadius: '50%', background: noteLook(c).bg, border: filterColor === c ? `2px solid ${noteLook(c).line}` : '2px solid transparent', cursor: 'pointer', outline: filterColor === c ? `2px solid ${noteLook(c).line}` : 'none', outlineOffset: 1 }}
              />
            ))}
          </div>
          {/* Archived toggle */}
          <button
            onClick={() => setShowArchived(v => !v)}
            style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 11.5, fontWeight: 600, color: showArchived ? 'var(--pu)' : 'var(--ink-2)', background: showArchived ? 'var(--pu-soft)' : 'var(--bg-2)', border: 'none', borderRadius: 7, padding: '5px 10px', cursor: 'pointer' }}
          >
            <Archive size={11} strokeWidth={2} />Archived
          </button>
        </div>

        {/* Masonry notes grid */}
        <div style={{ flex: 1, overflowY: 'auto', padding: '16px 22px' }}>
          {!ready && !failed ? (
            <div style={{ textAlign: 'center', padding: 40, color: 'var(--ink-3)', fontSize: 12.5 }}>Loading notes…</div>
          ) : filtered.length === 0 ? (
            <div style={{ textAlign: 'center', padding: 40 }}>
              <StickyNote size={32} color="var(--ink-3)" strokeWidth={1.2} style={{ margin: '0 auto 10px' }} />
              <div style={{ fontSize: 13, color: 'var(--ink-2)', fontWeight: 500 }}>{failed && !ready ? 'Your notes could not be loaded' : searchQ || filterColor ? 'No notes match your filters' : showArchived ? 'Nothing was put away' : 'No notes yet'}</div>
              {failed && !ready
                ? <button type="button" onClick={() => void loadNotes()} style={{ marginTop: 8, fontSize: 12, color: 'var(--pu)', background: 'none', border: 'none', cursor: 'pointer' }}>Try again</button>
                : <div style={{ fontSize: 11.5, color: 'var(--ink-3)', marginTop: 4 }}>Press Alt+N on any page to add a note</div>}
            </div>
          ) : (
            <div style={{ columns: '3 220px', gap: 12 }}>
              {filtered.map(n => (
                <div
                  key={n.key}
                  style={{
                    breakInside: 'avoid', marginBottom: 12,
                    background: noteLook(n.color).bg,
                    border: `1px solid color-mix(in srgb, ${noteLook(n.color).line} 45%, transparent)`,
                    borderRadius: 14, padding: '12px 14px',
                    boxShadow: '0 2px 8px -2px rgba(15,18,34,0.08)',
                    position: 'relative',
                  }}
                >
                  {/* Page context pill */}
                  <button
                    onClick={() => goToNote(n)}
                    style={{ display: 'flex', alignItems: 'center', gap: 4, marginBottom: 8, background: 'rgba(255,255,255,0.6)', border: '1px solid rgba(0,0,0,0.07)', borderRadius: 20, padding: '2px 8px', cursor: 'pointer', maxWidth: '100%' }}
                  >
                    <ArrowRight size={9} strokeWidth={2.5} style={{ flexShrink: 0 }} />
                    <span style={{ fontSize: 10, fontWeight: 600, color: 'rgba(0,0,0,0.55)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {pageName(n.route)}
                    </span>
                  </button>

                  {/* Note text */}
                  <p style={{ margin: 0, fontSize: 13, color: 'rgba(0,0,0,0.8)', lineHeight: 1.5, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                    {n.text || <em style={{ opacity: 0.5 }}>Empty note</em>}
                  </p>

                  {/* Footer */}
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 10 }}>
                    <span style={{ fontSize: 10, color: 'rgba(0,0,0,0.4)' }}>{timeAgo(n.updated_at)}</span>
                    <div style={{ display: 'flex', gap: 4 }}>
                      <button
                        onClick={() => changeNote(n.key, { pinned: !n.pinned })}
                        title={n.pinned ? 'Unpin' : 'Pin'}
                        style={{ background: n.pinned ? 'rgba(109,74,255,0.12)' : 'rgba(0,0,0,0.05)', border: 'none', borderRadius: 6, width: 22, height: 22, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}
                      >
                        <Pin size={10} strokeWidth={2.5} color={n.pinned ? 'var(--pu)' : 'rgba(0,0,0,0.4)'} />
                      </button>
                      <button
                        type="button"
                        onClick={() => changeNote(n.key, { archived: !n.archived })}
                        title={n.archived ? 'Bring back to its page' : 'Archive'}
                        aria-label={n.archived ? 'Bring back to its page' : 'Archive'}
                        style={{ background: 'rgba(0,0,0,0.05)', border: 'none', borderRadius: 6, height: 22, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', width: 22 }}
                      >
                        {n.archived ? <ArchiveRestore size={10} strokeWidth={2.5} color="rgba(0,0,0,0.4)" /> : <Archive size={10} strokeWidth={2.5} color="rgba(0,0,0,0.4)" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => (sure === n.key ? void deleteNote(n.key) : setSure(n.key))}
                        title="Delete for good"
                        aria-label="Delete for good"
                        style={{ background: 'rgba(0,0,0,0.05)', border: 'none', borderRadius: 6, height: 22, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', minWidth: 22, padding: sure === n.key ? '0 7px' : 0, fontSize: 10, fontWeight: 600, color: 'var(--err)' }}
                      >
                        {sure === n.key ? 'Delete?' : <Trash2 size={10} strokeWidth={2.5} color="rgba(0,0,0,0.4)" />}
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
