import { Suspense } from "react";
import { LibraryOverview } from "@/components/library/LibraryPages";

export default function LibraryConsolePage() {
  return (
    <Suspense fallback={null}>
      <LibraryOverview />
    </Suspense>
  );
}
