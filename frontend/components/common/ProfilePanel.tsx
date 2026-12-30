"use client";

/** The frame and the parts of a person's profile (staff and students). `onClose` makes it a side panel; without it, it is part of the page. */
import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { EyeOff, X, type LucideIcon } from "lucide-react";
import { AuthImage } from "@/components/shared/AuthImage";
import { initials } from "@/lib/transport/format";

export type Tone = "ok" | "warn" | "bad" | "pu";

export function Badge({ tone, children }: { tone?: Tone; children: React.ReactNode }) {
  return <span className={`pro-badge${tone ? ` pro-badge--${tone}` : ""}`}>{children}</span>;
}

interface Props<T extends string> {
  label: string;
  name: string;
  photo?: string | null;
  badge?: React.ReactNode;
  sub?: React.ReactNode;
  tabs: ReadonlyArray<readonly [T, string]>;
  tab: T;
  onTab: (tab: T) => void;
  footer?: React.ReactNode;
  onClose?: () => void;
  children: React.ReactNode;
}

export function ProfilePanel<T extends string>({ label, name, photo, badge, sub, tabs, tab, onTab, footer, onClose, children }: Props<T>) {
  const panel = useRef<HTMLElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const side = !!onClose;

  useEffect(() => {
    if (!side) return;
    const before = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    panel.current?.focus();
    // A question asked on top of the panel answers Escape itself.
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented && document.querySelectorAll('[role="dialog"], [role="alertdialog"]').length < 2) close.current?.();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      before?.focus?.();
    };
  }, [side]);

  useEffect(() => { if (body.current) body.current.scrollTop = 0; }, [tab]);

  const letters = <span className="pro-photo" aria-hidden="true">{initials(name)}</span>;
  const inside = (
    <>
      <header className="pro-head">
        {photo ? <AuthImage src={photo} alt={name} className="pro-photo" fallback={letters} /> : letters}
        <div className="pro-who">
          <h2><span>{name}</span>{badge}</h2>
          {sub && <p>{sub}</p>}
        </div>
        {side && <button type="button" className="pro-close" onClick={onClose} aria-label="Close"><X size={18} /></button>}
      </header>
      {tabs.length > 0 && (
        <div role="tablist" aria-label={label} className="pro-tabs">
          {tabs.map(([key, text]) => <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => onTab(key)}>{text}</button>)}
        </div>
      )}
      <div className="pro-body" ref={body}>{children}</div>
      {footer && <footer className="pro-foot">{footer}</footer>}
    </>
  );

  if (!side) return <div className="pro pro--page">{inside}</div>;
  return createPortal(
    <div className="pro-overlay" onClick={onClose} role="presentation">
      <aside ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-label={label} className="pro pro-panel" onClick={(e) => e.stopPropagation()}>{inside}</aside>
    </div>,
    document.body,
  );
}

export function ProCard({ title, icon: Icon, wide, children }: { title: string; icon?: LucideIcon; wide?: boolean; children: React.ReactNode }) {
  return (
    <section className={`pro-card${wide ? " pro-wide" : ""}`}>
      <h3 className="pro-card__title">{Icon && <Icon size={15} aria-hidden="true" />}{title}</h3>
      {children}
    </section>
  );
}

/** Rows of "label … value". An empty value shows a dash, so it is clear that it was not filled in. */
export function ProRows({ children }: { children: React.ReactNode }) {
  return <dl style={{ margin: 0 }}>{children}</dl>;
}

export function ProRow({ label, children }: { label: string; children?: React.ReactNode }) {
  const empty = children === undefined || children === null || children === false || children === "";
  return <div className="pro-row"><dt>{label}</dt><dd className={empty ? "pro-none" : undefined}>{empty ? "—" : children}</dd></div>;
}

export function ProFact({ icon: Icon, value, label }: { icon: LucideIcon; value: React.ReactNode; label: string }) {
  return <div className="pro-fact"><span className="pro-icon" aria-hidden="true"><Icon size={18} /></span><span><strong>{value}</strong><small>{label}</small></span></div>;
}

export function ProFeature({ icon: Icon, title, sub, badge, tone, children }: {
  icon: LucideIcon; title: string; sub?: React.ReactNode; badge?: React.ReactNode; tone?: "quiet" | "warn"; children?: React.ReactNode;
}) {
  return (
    <div className={`pro-feature${tone ? ` pro-feature--${tone}` : ""}`}>
      <div className="pro-feature__head">
        <span className="pro-icon" aria-hidden="true"><Icon size={18} /></span>
        <div><strong>{title}</strong>{sub && <small>{sub}</small>}</div>
        {badge !== undefined && <Badge>{badge}</Badge>}
      </div>
      {children && <div className="pro-feature__body">{children}</div>}
    </div>
  );
}

/** Said once above the details when the role may not see them, so an empty line is not taken for a missing answer. */
export function ProHidden() {
  return (
    <ProFeature icon={EyeOff} tone="quiet" title="Some details are hidden"
      sub="Addresses, identity numbers, bank and pay details are not shown to your role. An admin can allow them on Roles & Permissions." />
  );
}

export function ProChips({ items }: { items: string[] }) {
  return <div className="pro-chips">{items.map((t) => <span key={t} className="pro-chip">{t}</span>)}</div>;
}
