import { createContext, useContext, useEffect, type MutableRefObject } from "react";

export interface ErpTabsSlots {
  /** Where the open tab puts its subtitle and its buttons. Null until the header is on screen. */
  sub: HTMLElement | null;
  actions: HTMLElement | null;
  unsaved: MutableRefObject<boolean>;
}

export const ErpTabsContext = createContext<ErpTabsSlots | null>(null);

/** While `dirty`, changing tab asks first, so half-filled forms are not lost. */
export function useUnsavedTab(dirty: boolean) {
  const unsaved = useContext(ErpTabsContext)?.unsaved;
  useEffect(() => {
    if (!unsaved) return;
    unsaved.current = dirty;
    return () => { unsaved.current = false; };
  }, [unsaved, dirty]);
}
