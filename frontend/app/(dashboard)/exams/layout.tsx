import { Suspense } from "react";
import { ExamFocusProvider } from "@/contexts/ExamFocusContext";

export default function ExamsLayout({ children }: { children: React.ReactNode }) {
  // Suspense: the pages read their step from the address (lib/use-page-step.ts).
  return <ExamFocusProvider><Suspense>{children}</Suspense></ExamFocusProvider>;
}
