import { Suspense } from "react";
import { MembersPage } from "@/components/library/members/MembersPage";

export default function LibraryMembersPage() {
  return (
    <Suspense fallback={null}>
      <MembersPage />
    </Suspense>
  );
}
