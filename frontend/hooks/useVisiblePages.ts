'use client';
import { useMemo } from 'react';
import { flattenModules } from '@/lib/routes';
import { useVisibleModules } from './useVisibleModules';

/** Every page in this person's own menu, as a flat list for search and the assistant. */
export function useVisiblePages() {
  const modules = useVisibleModules();
  // The hook returns a new array each render; the paths say whether it really changed.
  const key = modules.map(m => [m.path, ...m.sub.map(s => s.path)].join()).join('|');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => flattenModules(modules), [key]);
}
