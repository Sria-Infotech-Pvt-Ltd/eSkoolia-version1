"use client";
import { LiveNumber } from "@/components/common/LiveNumber";
import { ErpTitle } from "@/components/common/ErpPage";
/** Page frame, hero, KPI card and mount skeleton (Master Prompt §3.3, §4.4, §4.10, §4.22). */
import { useEffect, useState } from "react";
import { useTransportSection } from "./sectionContext";
import { T } from "./tokens";

/**
 * The page frame of the whole ERP (styles/erp-page.css).
 * Inside a combined page (TransportSections) the frame is already drawn, so a
 * section's own TransportPage renders its content only.
 */
export function TransportPage({ hub, compact, children }: {
  hub?: boolean;
  /** Less wrapper/frame padding (Drivers / Attendants). */
  compact?: boolean;
  children: React.ReactNode;
}) {
  const section = useTransportSection();
  if (section) return <>{children}</>;
  return (
    <div className={compact ? "erp-page tp-wrap tp-wrap--compact" : "erp-page tp-wrap"}>
      <div className={hub ? "erp-frame tp-frame tp-frame--hub" : compact ? "erp-frame tp-frame tp-frame--compact" : "erp-frame tp-frame"}>
        <div className="tp-inner">{children}</div>
      </div>
    </div>
  );
}

/** The page title of the whole ERP (ErpTitle). `eyebrow` names the area for the reader of the code; it is not shown. */
export function PageHero({
  title, accent, sub, actions, eyebrowAddon,
}: {
  eyebrow: string; title: string; accent: string; sub: string; actions?: React.ReactNode;
  /** Extra element before the actions (e.g. the Live Tracking "LIVE" pill). */
  eyebrowAddon?: React.ReactNode;
  /** Kept for the callers; the title has one size everywhere. */
  compact?: boolean;
}) {
  // A lower section of a combined page gets a smaller <h2> heading; the page keeps one <h1>.
  const sub2 = useTransportSection()?.primary === false;
  return <ErpTitle as={sub2 ? "h2" : "h1"} title={title} accent={accent} sub={sub} actions={eyebrowAddon || actions ? <>{eyebrowAddon}{actions}</> : undefined} />;
}

/** True for the first `ms` after mount — drives KPI / stat-tile skeletons. */
export function useMountSkeleton(ms = 400): boolean {
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    const t = setTimeout(() => setLoading(false), ms);
    return () => clearTimeout(t);
  }, [ms]);
  return loading;
}

export function KpiCard({
  label, value, sub, color = T.ink, loading, compact,
}: { label: string; value: React.ReactNode; sub?: string; color?: string; loading?: boolean; compact?: boolean }) {
  return (
    <div className="tp-card" style={{ padding: compact ? "12px 14px" : 14, minHeight: compact ? 0 : 96 }}>
      {loading ? (
        <>
          <div className="tp-skel" style={{ width: 96, height: 10 }} />
          <div className="tp-skel" style={{ width: 70, height: 34, marginTop: compact ? 8 : 12 }} />
        </>
      ) : compact ? (
        // Value and sub-text share one row (wrapping on narrow cards); sizes unchanged.
        <>
          <div style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: "0.08em", color: T.grey, fontWeight: 850 }}>{label}</div>
          <div style={{ display: "flex", alignItems: "baseline", flexWrap: "wrap", gap: "4px 10px", marginTop: 8 }}>
            <div style={{ fontSize: 34, fontWeight: 850, lineHeight: 1, color }}><LiveNumber value={value} /></div>
            {sub && <div style={{ fontSize: 12, color: T.muted, minWidth: 0 }}>{sub}</div>}
          </div>
        </>
      ) : (
        <>
          <div style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: "0.08em", color: T.grey, fontWeight: 850 }}>{label}</div>
          <div style={{ fontSize: 34, fontWeight: 850, lineHeight: 1, marginTop: 10, color }}><LiveNumber value={value} /></div>
          {sub && <div style={{ fontSize: 12, color: T.muted, marginTop: 8 }}>{sub}</div>}
        </>
      )}
    </div>
  );
}

/** `cols={3}` when a page shows three cards (e.g. a hidden fee card), so no empty slot is left. */
export function KpiGrid({ children, cols = 4 }: { children: React.ReactNode; cols?: 3 | 4 }) {
  return <div className={cols === 3 ? "tp-kpi-grid tp-kpi-grid--3" : "tp-kpi-grid"}>{children}</div>;
}

/** Centred empty/notice line (§4.13). */
export function EmptyLine({ children, compact }: { children: React.ReactNode; compact?: boolean }) {
  return <div style={{ padding: compact ? "12px 0" : "32px 0", textAlign: "center", fontSize: 13, color: T.muted }}>{children}</div>;
}
