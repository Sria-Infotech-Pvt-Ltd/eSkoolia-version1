'use client';
import { useMemo } from 'react';
import { Inbox } from 'lucide-react';
import { flattenModules } from '@/lib/routes';
import { usePermissions } from './usePermissions';
import { useVisibleModules } from './useVisibleModules';

const INBOX: Record<string, string> = { teacher: '/teacher/inbox', parent: '/parent/inbox' };

/** Every page in this person's own menu, and the inbox in the top bar, as a flat list for search and the assistant. */
export function useVisiblePages() {
  const modules = useVisibleModules();
  const portal = usePermissions().me?.portal_type;
  // The hook returns a new array each render; the paths say whether it really changed.
  const key = modules.map(m => [m.path, ...m.sub.map(s => s.path)].join()).join('|');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => {
    const pages = flattenModules(modules);
    if (!portal || portal === 'student') return pages;
    return [...pages, { modId: 'inbox', label: 'Inbox', path: INBOX[portal] ?? '/inbox', icon: Inbox, bg: '#EEF2FF', ic: '#4F46E5', permission: undefined }];
  }, [key, portal]);
}
