import { redirect } from "next/navigation";
import { tabHref } from "@/lib/tab-link";

/** Now a tab of /library/console. Old links and bookmarks still open it. */
export default function LibraryPeriodsRedirect({ searchParams }: { searchParams: Record<string, string | string[] | undefined> }) {
  redirect(tabHref("/library/console", "visits", searchParams));
}
