import { redirect } from "next/navigation";
import { tabHref } from "@/lib/tab-link";

/** Now a tab of /library/reports. Old links and bookmarks still open it. */
export default function LibrarySettingsRedirect({ searchParams }: { searchParams: Record<string, string | string[] | undefined> }) {
  redirect(tabHref("/library/reports", "settings", searchParams));
}
