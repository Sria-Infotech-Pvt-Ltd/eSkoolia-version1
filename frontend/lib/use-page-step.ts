"use client";

import { useSearchParams } from "next/navigation";

/** The step of a page kept in its address (?step=2), so links, the back button and a reload all land on the same step. */
export function usePageStep(last: number): [number, (step: number) => void] {
  const asked = Number(useSearchParams()?.get("step"));
  const step = Number.isInteger(asked) && asked >= 1 && asked <= last ? asked : 1;
  return [step, (next) => window.history.pushState(null, "", `?step=${next}`)];
}
