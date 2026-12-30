"use client";

import { LiveNumber } from "@/components/common/LiveNumber";
import { useContext, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ErpTabsContext } from "./erpTabsContext";

/**
 * The page frame and title used on every ERP page. Styles: styles/erp-page.css,
 * taken from Students > Student List. A page passes its text and actions only.
 * Inside ErpTabs the frame and title belong to the tabs, so the page fills in its
 * subtitle and actions there and adds only its content.
 */
export function ErpPage({ title, accent, sub, actions, children }: {
  /** First words of the title, e.g. "Library". */
  title: string;
  /** Last words, shown in purple italics, e.g. "members". */
  accent?: string;
  sub?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  const tabs = useContext(ErpTabsContext);
  if (tabs) {
    return (
      <>
        {tabs.sub && sub ? createPortal(sub, tabs.sub) : null}
        {tabs.actions && actions ? createPortal(actions, tabs.actions) : null}
        {children}
      </>
    );
  }
  return (
    <ErpFrame>
      <ErpTitle title={title} accent={accent} sub={sub} actions={actions} />
      {children}
    </ErpFrame>
  );
}

/** The frame alone, for a page that places its own ErpTitle. */
export function ErpFrame({ children, className }: { children?: ReactNode; className?: string }) {
  return (
    <div className={className ? `erp-page ${className}` : "erp-page"}>
      <div className="erp-frame">{children}</div>
    </div>
  );
}

export function ErpTitle({ title, accent, sub, actions, tabs, as: Heading = "h1" }: {
  title: string;
  /** Left out: the last word of a longer title. */
  accent?: string;
  sub?: ReactNode; actions?: ReactNode;
  /** An ErpSwitch, shown under the title. */
  tabs?: ReactNode;
  /** "h2" for the second section of a page that already has its title. */
  as?: "h1" | "h2";
}) {
  const cut = accent === undefined ? title.lastIndexOf(" ") : -1;
  const first = cut > 0 ? title.slice(0, cut) : title;
  const last = cut > 0 ? title.slice(cut + 1) : accent;
  return (
    <header className="erp-head">
      <div className="erp-head__text">
        <Heading className="erp-title">
          {first}
          {last ? <> <em>{last}</em></> : null}
        </Heading>
        {sub ? <p className="erp-sub">{sub}</p> : null}
      </div>
      {actions ? <div className="erp-actions">{actions}</div> : null}
      {tabs}
    </header>
  );
}

export function ErpStat({ label, value, hint, attention }: { label: string; value: ReactNode; hint?: ReactNode; attention?: boolean }) {
  return (
    <article className={attention ? "erp-stat erp-stat--attention" : "erp-stat"}>
      <p className="erp-stat__label">{label}</p>
      <p className="erp-stat__value"><LiveNumber value={value} /></p>
      <p className="erp-stat__hint">{hint ?? "\u00A0"}</p>
    </article>
  );
}
