'use client';
import { useState, useRef, useEffect } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { motion } from 'framer-motion';
import { Clock } from 'lucide-react';
import type { ModuleRoute } from '@/lib/routes';

// Modules that are visible in nav but show Coming Soon on hover
const COMING_SOON_IDS = new Set(['reports']);

// Individual sub-pages that show Coming Soon when navigated to
const COMING_SOON_PATHS = new Set([
  '/academics/class-room', '/academics/class-routine', '/academics/lessons',
  '/academics/topics', '/academics/homework-add', '/academics/homework-evaluation-report',
  '/academics/homework-list', '/academics/other-downloads-list', '/academics/study-material-list',
  '/academics/syllabus-list', '/academics/upload-content', '/academics/assignment-list',
  '/academics/lesson-planner',
]);

const FEES_SOON_BADGE_PATHS = new Set<string>([]);

export function ModulePill({ mod, exactMatch = false }: { mod: ModuleRoute; exactMatch?: boolean }) {
  const comingSoon = COMING_SOON_IDS.has(mod.id);
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ top: 0, left: 0 });
  const [csActive, setCsActive] = useState(false);
  const csTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const btnRef = useRef<HTMLAnchorElement>(null);
  const dropRef = useRef<HTMLDivElement>(null);
  const enterTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const leaveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const seg = mod.path.split('/')[1];
  const active = exactMatch
    ? pathname === mod.path || pathname.startsWith(mod.path + '/')
    : Boolean(seg && pathname.startsWith('/' + seg)) ||
      (mod.path === '/dashboard' && (pathname === '/dashboard' || pathname === '/'));

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      const t = e.target as Node;
      if (
        btnRef.current && !btnRef.current.contains(t) &&
        dropRef.current && !dropRef.current.contains(t)
      ) setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  const handleEnter = () => {
    clearTimeout(leaveTimer.current);
    enterTimer.current = setTimeout(() => {
      if (btnRef.current) {
        const r = btnRef.current.getBoundingClientRect();
        setPos({ top: r.bottom + 4, left: r.left });
      }
      setOpen(true);
    }, 180);
  };
  const handleLeave = () => {
    clearTimeout(enterTimer.current);
    leaveTimer.current = setTimeout(() => { setOpen(false); setCsActive(false); clearTimeout(csTimer.current); }, 140);
  };

  return (
    <div style={{ flexShrink: 0 }} onMouseEnter={handleEnter} onMouseLeave={handleLeave}>
      <Link
        ref={btnRef}
        href={mod.path}
        data-active={active ? 'true' : 'false'}
        style={{
          position: 'relative', isolation: 'isolate', display: 'flex', alignItems: 'center', gap: 6,
          padding: '0 10px', height: 34, borderRadius: 8, fontSize: 12.5, fontWeight: 500,
          textDecoration: 'none', whiteSpace: 'nowrap', transition: 'color 0.15s, background 0.15s',
          color: active ? 'var(--pu-deep)' : 'var(--ink-2)',
        }}
        onMouseEnter={e => {
          if (!active) (e.currentTarget as HTMLAnchorElement).style.color = 'var(--ink-1)';
        }}
        onMouseLeave={e => {
          if (!active) (e.currentTarget as HTMLAnchorElement).style.color = 'var(--ink-2)';
        }}
      >
        <mod.icon size={16} strokeWidth={1.7} />
        {mod.name}
        {active && (
          // Slides from the last module to this one.
          <motion.span layoutId="nav-module" transition={{ type: 'spring', stiffness: 420, damping: 34 }} style={{
            position: 'absolute', inset: 0, zIndex: -1,
            background: 'var(--pu-soft)', borderRadius: 10,
          }} />
        )}
      </Link>

      {open && (comingSoon || mod.sub.length > 0) && (
        <div
          ref={dropRef}
          className="erp-pop"
          onMouseEnter={() => clearTimeout(leaveTimer.current)}
          onMouseLeave={handleLeave}
          style={{
            position: 'fixed',
            top: pos.top,
            left: pos.left,
            minWidth: comingSoon ? 200 : 260,
            maxWidth: 320,
            background: 'var(--bg-1)', border: '1px solid var(--bd)', borderRadius: 12,
            padding: comingSoon ? '12px 14px' : 6, zIndex: 500,
            boxShadow: '0 14px 32px -10px rgba(14,16,32,0.18)',
            maxHeight: 'calc(100vh - 80px)',
            overflowY: 'auto',
          }}
        >
          {comingSoon ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <div style={{
                width: 30, height: 30, borderRadius: 8, flexShrink: 0,
                background: 'var(--pu-soft, #EDE9FE)',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
              }}>
                <Clock size={14} strokeWidth={1.75} style={{ color: 'var(--pu, #6D28D9)' }} />
              </div>
              <div>
                <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--ink-1)' }}>Coming Soon</div>
                <div style={{ fontSize: 11, color: 'var(--ink-3)', marginTop: 1 }}>This module is under development</div>
              </div>
            </div>
          ) : (
            <>
              <div style={{
                padding: '8px 10px', fontSize: 10.5, fontWeight: 600,
                letterSpacing: '0.06em', textTransform: 'uppercase',
                color: 'var(--ink-3)', borderBottom: '1px solid var(--bd)',
                marginBottom: 4, display: 'flex', alignItems: 'center', justifyContent: 'space-between',
              }}>
                <span>{mod.name}</span>
                <span style={{ fontFamily: 'monospace', fontSize: 10 }}>{mod.sub.length} pages</span>
              </div>
              {!csActive && mod.sub.map(s => {
                const SubIcon = s.icon ?? mod.icon;
                const subComingSoon = COMING_SOON_PATHS.has(s.path);
                const showSoonBadge = subComingSoon || FEES_SOON_BADGE_PATHS.has(s.path);
                return (
                  <Link
                    key={s.path}
                    href={s.path}
                    onClick={(e) => {
                      if (subComingSoon) {
                        e.preventDefault();
                        setCsActive(true);
                        clearTimeout(csTimer.current);
                        csTimer.current = setTimeout(() => setCsActive(false), 2500);
                      } else {
                        setOpen(false);
                      }
                    }}
                    style={{
                      display: 'flex', alignItems: 'center', gap: 10,
                      height: 36, padding: '0 10px', borderRadius: 8,
                      fontSize: 12.5, color: 'var(--ink-1)', textDecoration: 'none',
                      transition: 'background 0.12s',
                    }}
                    onMouseEnter={e => ((e.currentTarget as HTMLAnchorElement).style.background = 'var(--bg-2)')}
                    onMouseLeave={e => ((e.currentTarget as HTMLAnchorElement).style.background = 'transparent')}
                  >
                    <span style={{
                      width: 24, height: 24, borderRadius: 6, flexShrink: 0,
                      background: mod.bg, display: 'flex', alignItems: 'center', justifyContent: 'center',
                    }}>
                      <SubIcon size={14} strokeWidth={1.75} style={{ color: mod.ic }} />
                    </span>
                    <span style={{ flex: 1 }}>{s.label}</span>
                    {showSoonBadge && (
                      <span style={{
                        fontSize: 10, fontWeight: 700, letterSpacing: '0.02em',
                        color: '#fff', background: 'var(--pu, #6D28D9)',
                        borderRadius: 999, padding: '1px 7px', marginLeft: 6, flexShrink: 0,
                      }}>Soon</span>
                    )}
                  </Link>
                );
              })}
              {csActive && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 10px' }}>
                  <div style={{
                    width: 30, height: 30, borderRadius: 8, flexShrink: 0,
                    background: 'var(--pu-soft, #EDE9FE)',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                  }}>
                    <Clock size={14} strokeWidth={1.75} style={{ color: 'var(--pu, #6D28D9)' }} />
                  </div>
                  <div>
                    <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--ink-1)' }}>Coming Soon</div>
                    <div style={{ fontSize: 11, color: 'var(--ink-3)', marginTop: 1 }}>This feature is under development</div>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
