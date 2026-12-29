'use client';
import { useState, useEffect, useCallback } from 'react';

export interface PinItem {
  path: string;
  label: string;
  modId: string;
}

interface UserPrefs {
  /** null until the person changes their pins: they then see the shortcuts of their own menu. */
  pins: PinItem[] | null;
  showQuickAccess: boolean;
  showRecents: boolean;
}

const DEFAULT_PREFS: UserPrefs = {
  pins: null,
  showQuickAccess: true,
  showRecents: true,
};

const LS_KEY = 'eskoolia_prefs';

function loadFromStorage(): UserPrefs {
  if (typeof window === 'undefined') return DEFAULT_PREFS;
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return DEFAULT_PREFS;
    return { ...DEFAULT_PREFS, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_PREFS;
  }
}

export function useUserPrefs() {
  const [prefs, setPrefs] = useState<UserPrefs>(DEFAULT_PREFS);

  useEffect(() => {
    setPrefs(loadFromStorage());
  }, []);

  const savePrefs = useCallback((next: UserPrefs) => {
    setPrefs(next);
    if (typeof window !== 'undefined') {
      localStorage.setItem(LS_KEY, JSON.stringify(next));
    }
  }, []);

  const updatePrefs = useCallback((partial: Partial<UserPrefs>) => {
    setPrefs(prev => {
      const next = { ...prev, ...partial };
      if (typeof window !== 'undefined') {
        localStorage.setItem(LS_KEY, JSON.stringify(next));
      }
      return next;
    });
  }, []);

  return { prefs, updatePrefs, savePrefs };
}
