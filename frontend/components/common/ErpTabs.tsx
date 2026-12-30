"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useMemo, useRef, useState, type ReactNode } from "react";
import { ErpFrame } from "./ErpPage";
import { ErpTabsContext } from "./erpTabsContext";

export interface ErpTab {
  key: string;
  label: string;
  /** Leave out tabs this person may not open. */
  show?: boolean;
  /** A number waiting for attention. Hidden at 0. */
  count?: number;
  content: ReactNode;
}

/**
 * Several screens as one page: one title, one row of tabs, and the open tab in the address
 * (?tab=key) so it can be bookmarked and the Back button works. Render inside <Suspense>.
 */
export function ErpTabs({ title, accent, tabs }: { title: string; accent?: string; tabs: ErpTab[] }) {
  const pathname = usePathname();
  const wanted = useSearchParams().get("tab");
  const [sub, setSub] = useState<HTMLElement | null>(null);
  const [actions, setActions] = useState<HTMLElement | null>(null);
  const unsaved = useRef(false);
  const slots = useMemo(() => ({ sub, actions, unsaved }), [sub, actions]);

  const visible = tabs.filter((tab) => tab.show !== false);
  // With no tab allowed, the first one explains which permission is missing.
  const open = visible.find((tab) => tab.key === wanted) ?? visible[0] ?? tabs[0];

  return (
    <ErpFrame>
      <header className="erp-head">
        <div className="erp-head__text">
          <h1 className="erp-title">
            {title}
            {accent ? <> <em>{accent}</em></> : null}
          </h1>
          <p className="erp-sub" ref={setSub} />
        </div>
        <div className="erp-actions" ref={setActions} />
        {visible.length > 1 ? (
          <nav className="erp-tabs" aria-label={`${title} ${accent ?? ""} sections`.replace("  ", " ")}>
            {visible.map((tab) => (
              <Link
                key={tab.key}
                href={`${pathname}?tab=${tab.key}`}
                scroll={false}
                className="erp-tab"
                aria-current={tab.key === open.key ? "page" : undefined}
                onClick={(event) => {
                  if (tab.key !== open.key && unsaved.current && !window.confirm("You have changes that are not saved. Leave them?")) event.preventDefault();
                }}
              >
                {tab.label}
                {tab.count ? <span className="erp-tab__count">{tab.count > 99 ? "99+" : tab.count}</span> : null}
              </Link>
            ))}
          </nav>
        ) : null}
      </header>
      <ErpTabsContext.Provider value={slots}>{open.content}</ErpTabsContext.Provider>
    </ErpFrame>
  );
}
