import { redirect } from "next/navigation";
import { tabHref } from "@/lib/tab-link";

/** Now a tab of /library/catalogue. Old links and bookmarks still open it. */
export default function LibraryStockCheckRedirect({ searchParams }: { searchParams: Record<string, string | string[] | undefined> }) {
  redirect(tabHref("/library/catalogue", "stock-check", searchParams));
}
