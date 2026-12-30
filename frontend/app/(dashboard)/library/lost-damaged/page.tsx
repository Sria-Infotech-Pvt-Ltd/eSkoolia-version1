import { redirect } from "next/navigation";
import { tabHref } from "@/lib/tab-link";

/** Now a tab of /library/issue-desk. Old links and bookmarks still open it. */
export default function LibraryLostDamagedRedirect({ searchParams }: { searchParams: Record<string, string | string[] | undefined> }) {
  redirect(tabHref("/library/issue-desk", "lost", searchParams));
}
