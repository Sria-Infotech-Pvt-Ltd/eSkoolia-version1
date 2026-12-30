"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

/** A button that opens a small panel under it. Closes on Escape, on a click outside and, with `closeOnPick`, after a choice. */
export function ErpMenu({ label, icon, children, className = "erp-btn", disabled, closeOnPick = true, title }: {
  label: ReactNode;
  icon?: ReactNode;
  children: ReactNode;
  className?: string;
  disabled?: boolean;
  closeOnPick?: boolean;
  title?: string;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent) => { if (!box.current?.contains(event.target as Node)) setOpen(false); };
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", key); };
  }, [open]);

  return (
    <div className="erp-menu" ref={box}>
      <button ref={button} type="button" className={className} title={title} disabled={disabled} aria-expanded={open} onClick={() => setOpen((was) => !was)}>
        {icon}{label}
      </button>
      {open ? <div className="erp-menu__panel" onClick={closeOnPick ? () => setOpen(false) : undefined}>{children}</div> : null}
    </div>
  );
}
