"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

const DURATION = 700;
const useBeforePaint = typeof window === "undefined" ? useEffect : useLayoutEffect;

/** Splits "₹1,250", "98%" or "50 km/h" around its number. Text with no number, or with two ("0/60"), is left as it is. */
function parse(value: ReactNode) {
  const text = typeof value === "number" ? String(value) : value;
  if (typeof text !== "string") return null;
  const match = /^(\D*)(\d[\d,]*)(\D*)$/.exec(text);
  if (!match) return null;
  const amount = Number(match[2].replace(/,/g, ""));
  return Number.isSafeInteger(amount) ? { before: match[1], amount, after: match[3], grouped: match[2].includes(",") } : null;
}

/** A figure that counts to its value when it appears or changes. The final text is always exactly `value`. */
export function LiveNumber({ value }: { value: ReactNode }) {
  const [shown, setShown] = useState<string | null>(null);
  const from = useRef(0);
  const parsed = parse(value);
  const amount = parsed?.amount ?? null;

  useBeforePaint(() => {
    if (amount === null || amount === from.current) return;
    if (!window.matchMedia?.("(prefers-reduced-motion: no-preference)").matches) { from.current = amount; return; }
    const start = from.current;
    const began = performance.now();
    let frame = 0;
    const step = (now: number) => {
      const progress = Math.min(1, Math.max(0, (now - began) / DURATION));
      const current = Math.round(start + (amount - start) * (1 - (1 - progress) ** 4));
      from.current = current;
      if (progress < 1) {
        setShown(parsed?.grouped ? current.toLocaleString("en-IN") : String(current));
        frame = requestAnimationFrame(step);
      } else {
        setShown(null);
      }
    };
    step(began);
    return () => { cancelAnimationFrame(frame); setShown(null); };
    // Only a new figure starts the count: `parsed` is a new object on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [amount]);

  if (!parsed || shown === null) return <>{value}</>;
  return <span className="erp-live-number">{parsed.before}{shown}{parsed.after}</span>;
}
