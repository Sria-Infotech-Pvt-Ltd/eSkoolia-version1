"use client";

import { KeyboardEvent, ReactNode, RefObject } from "react";
import { inputStyle } from "../catalogue/ui";

interface Props {
  value: string;
  onChange: (value: string) => void;
  /** Called on Enter. A scanner types the code and presses Enter, so this resolves it at once. */
  onSubmit: (value: string) => void;
  inputRef: RefObject<HTMLInputElement>;
  placeholder: string;
  label: string;
  loading?: boolean;
  /** The suggestion list, or an error or empty message. */
  children?: ReactNode;
}

/** The one search box of a desk tab. The parent refocuses it after every action. */
export function DeskSearch({ value, onChange, onSubmit, inputRef, placeholder, label, loading, children }: Props) {
  return (
    <div style={{ display: "grid", gap: 8 }}>
      <input
        ref={inputRef}
        aria-label={label}
        style={{ ...inputStyle, height: 42, fontSize: 15 }}
        value={value}
        autoFocus
        autoComplete="off"
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            if (value.trim()) onSubmit(value);
          }
        }}
      />
      <div aria-live="polite" style={{ fontSize: 11, color: "var(--ink-3)" }} hidden={!loading}>
        {loading ? "Searching..." : ""}
      </div>
      {children}
    </div>
  );
}

/** A scanner types into whatever has focus. On a button, send its characters to the search box so the scan's Enter cannot press the button. */
export function typeInto(event: KeyboardEvent, inputRef: RefObject<HTMLInputElement>) {
  if (event.key.length === 1 && event.key !== " " && !event.ctrlKey && !event.metaKey && !event.altKey) inputRef.current?.focus();
}

export function SuggestionList({ children }: { children: ReactNode }) {
  return (
    <div role="listbox" style={{ border: "1px solid var(--erp-line)", borderRadius: 10, background: "var(--bg-1)", overflow: "hidden" }}>
      {children}
    </div>
  );
}

export function SuggestionRow({ onPick, children }: { onPick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      role="option"
      aria-selected={false}
      onClick={onPick}
      style={{
        display: "flex", width: "100%", justifyContent: "space-between", alignItems: "center", gap: 10, padding: "9px 12px",
        border: "none", borderBottom: "1px solid var(--erp-row)", background: "var(--bg-1)", cursor: "pointer", textAlign: "left",
        color: "var(--ink-1)", fontSize: 13,
      }}
    >
      {children}
    </button>
  );
}
