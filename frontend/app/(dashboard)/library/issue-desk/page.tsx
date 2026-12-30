import { Suspense } from "react";
import { LibraryDesk } from "@/components/library/LibraryPages";

export default function LibraryIssueDeskPage() {
  return (
    <Suspense fallback={null}>
      <LibraryDesk />
    </Suspense>
  );
}
