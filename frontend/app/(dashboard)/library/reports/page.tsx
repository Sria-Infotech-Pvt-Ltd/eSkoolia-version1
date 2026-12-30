import { Suspense } from "react";
import { LibraryRecords } from "@/components/library/LibraryPages";

export default function LibraryReportsPage() {
  return (
    <Suspense fallback={null}>
      <LibraryRecords />
    </Suspense>
  );
}
