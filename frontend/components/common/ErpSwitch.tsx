"use client";

import type { ElementType } from "react";

/** Tabs that switch content inside one page, in the look of ErpTabs. Place them in the ErpTitle `tabs` slot. */
export function ErpSwitch<T extends string>({ options, value, onChange, label }: {
  options: ReadonlyArray<{ id: T; label: string; icon?: ElementType }>;
  value: T;
  onChange: (id: T) => void;
  /** Read aloud by screen readers, e.g. "Postal records". */
  label: string;
}) {
  return (
    <div className="erp-tabs" role="tablist" aria-label={label}>
      {options.map(({ id, label: text, icon: Icon }) => (
        <button key={id} type="button" role="tab" aria-selected={value === id} className="erp-tab" onClick={() => onChange(id)}>
          {Icon ? <Icon size={13} strokeWidth={1.8} aria-hidden /> : null}
          {text}
        </button>
      ))}
    </div>
  );
}
