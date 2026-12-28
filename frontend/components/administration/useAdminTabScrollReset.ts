"use client";

import { useEffect, useRef } from "react";

/**
 * Administration tab pages only: scroll back to the top when the page mounts
 * (sub-nav switch) or when the active tab changes, so a new tab never opens
 * at the previous tab's scroll position. Resets the tab content container
 * (returned ref) and the dashboard's scrolling <main id="main-content">.
 */
export function useAdminTabScrollReset(activeTab: string) {
  const contentRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    contentRef.current?.scrollTo({ top: 0, left: 0 });
    document.getElementById("main-content")?.scrollTo({ top: 0, left: 0 });
  }, [activeTab]);

  return contentRef;
}
