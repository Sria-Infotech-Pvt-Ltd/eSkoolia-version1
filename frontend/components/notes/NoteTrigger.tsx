'use client';
import { useState, useRef, useEffect, useCallback } from 'react';
import { usePathname } from 'next/navigation';
import { StickyNote } from 'lucide-react';
import { NOTE_COLORS, NOTE_LABELS, OPEN_ALL_NOTES, addNote, noteLook, useNotes, type NoteColor } from '@/lib/notes';
import { AllNotes } from './AllNotes';

export function NoteTrigger() {
  const [open, setOpen] = useState(false);
  const [showTooltip, setShowTooltip] = useState(false);
  const [allNotesOpen, setAllNotesOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const pathname = usePathname();
  const pageNoteCount = useNotes().notes.filter(n => n.route === pathname && !n.archived).length;

  const createNote = useCallback((color: NoteColor) => {
    setOpen(false);
    // Each new note a little lower, so one does not hide another.
    const step = (pageNoteCount % 6) * 34;
    const key = addNote(pathname, color, { x: 80 + step, y: 120 + step });
    window.dispatchEvent(new CustomEvent('eskoolia:note-added', { detail: key }));
  }, [pathname, pageNoteCount]);

  // Alt+N and Alt+Shift+N: browsers keep Ctrl+N for themselves.
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.code !== 'KeyN') return;
      e.preventDefault();
      if (e.shiftKey) setAllNotesOpen(v => !v); else setOpen(v => !v);
    };
    const openAll = () => setAllNotesOpen(true);
    document.addEventListener('keydown', handler);
    window.addEventListener(OPEN_ALL_NOTES, openAll);
    return () => { document.removeEventListener('keydown', handler); window.removeEventListener(OPEN_ALL_NOTES, openAll); };
  }, []);

  // Close on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button
        id="note-trigger"
        onClick={() => setOpen(v => !v)}
        onMouseEnter={() => setShowTooltip(true)}
        onMouseLeave={() => setShowTooltip(false)}
        aria-label="Add sticky note (Alt+N)"
        style={{
          position: 'relative',
          width: 36, height: 36, borderRadius: 8, border: 'none',
          background: open ? 'var(--pu-soft)' : 'transparent',
          color: open ? 'var(--pu)' : 'var(--ink-2)',
          cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
          transition: 'background 0.15s, color 0.15s',
        }}
      >
        <StickyNote size={15} strokeWidth={1.6} />
        {pageNoteCount > 0 && (
          <span style={{
            position: 'absolute', top: -1, right: -1,
            minWidth: 16, height: 16, padding: '0 4px', borderRadius: 20,
            background: 'var(--pu)', color: '#fff', fontSize: 9, fontWeight: 700,
            display: 'flex', alignItems: 'center', justifyContent: 'center', lineHeight: 1,
          }}>
            {pageNoteCount}
          </span>
        )}
      </button>

      {/* Tooltip */}
      {showTooltip && !open && (
        <div style={{
          position: 'absolute', top: 'calc(100% + 6px)', right: 0, background: 'var(--ink-1)',
          color: '#fff', fontSize: 10.5, padding: '4px 8px', borderRadius: 6, whiteSpace: 'nowrap', zIndex: 200,
          pointerEvents: 'none',
        }}>
          Sticky notes <kbd style={{ background: 'rgba(255,255,255,0.2)', borderRadius: 3, padding: '1px 4px', fontSize: 9 }}>Alt+N</kbd>
        </div>
      )}

      {/* Color picker popover */}
      {open && (
        <div style={{
          position: 'absolute', top: 'calc(100% + 8px)', right: 0,
          background: 'var(--bg-1)', border: '1px solid var(--bd)',
          borderRadius: 14, padding: '12px 14px', boxShadow: 'var(--sh-3)',
          zIndex: 200, width: 210,
          animation: 'fadeIn 0.15s ease both',
        }}>
          <div style={{ fontSize: 10, fontWeight: 700, color: 'var(--ink-3)', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 10 }}>
            New note for this page
          </div>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'center', marginBottom: 10 }}>
            {NOTE_COLORS.map(c => (
              <button
                key={c}
                type="button"
                aria-label={`New note: ${NOTE_LABELS[c]}`}
                onClick={() => createNote(c)}
                title={NOTE_LABELS[c]}
                style={{
                  width: 26, height: 26, borderRadius: '50%', border: `2px solid ${noteLook(c).line}`,
                  background: noteLook(c).bg, cursor: 'pointer', transition: 'transform 0.15s',
                }}
                onMouseEnter={e => (e.currentTarget.style.transform = 'scale(1.2)')}
                onMouseLeave={e => (e.currentTarget.style.transform = 'scale(1)')}
              />
            ))}
          </div>
          <div style={{ borderTop: '1px solid var(--bd)', paddingTop: 8, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <button
              onClick={() => { setOpen(false); setAllNotesOpen(true); }}
              style={{ fontSize: 10.5, color: 'var(--pu)', background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}
            >
              Open all my notes →
            </button>
            <span style={{ fontSize: 10, color: 'var(--ink-3)' }}>Alt+Shift+N</span>
          </div>
        </div>
      )}

      {/* All Notes modal */}
      <AllNotes open={allNotesOpen} onClose={() => setAllNotesOpen(false)} />
    </div>
  );
}
