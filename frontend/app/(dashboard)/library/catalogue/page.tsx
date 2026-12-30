import { Suspense } from "react";
import { LibraryBooks } from "@/components/library/LibraryPages";

export default function LibraryCataloguePage() {
  return (
    <Suspense fallback={null}>
      <LibraryBooks />
    </Suspense>
  );
}
