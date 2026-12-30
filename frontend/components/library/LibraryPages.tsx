"use client";

import { ErpTabs } from "@/components/common/ErpTabs";
import { useLostDamagedPending } from "@/hooks/useLostDamagedPending";
import { usePermissions } from "@/hooks/usePermissions";
import { AcquisitionsPage } from "./acquisitions/AcquisitionsPage";
import { CataloguePage } from "./catalogue/CataloguePage";
import { ConsolePage } from "./console/ConsolePage";
import { IssueDeskPage } from "./issue-desk/IssueDeskPage";
import { LostDamagedPage } from "./lost-damaged/LostDamagedPage";
import { PeriodsPage } from "./periods/PeriodsPage";
import { ReportsPage } from "./reports/ReportsPage";
import { SettingsPage } from "./settings/SettingsPage";
import { StockCheckPage } from "./stock-check/StockCheckPage";
import { TransactionsPage } from "./transactions/TransactionsPage";

/* The library's screens grouped by the job being done. Each tab shows only to people whose role allows it. */

export function LibraryOverview() {
  const { can } = usePermissions();
  return (
    <ErpTabs title="Library" accent="overview" tabs={[
      { key: "today", label: "Today", show: can("library.console.view"), content: <ConsolePage /> },
      { key: "visits", label: "Class visits", show: can("library.periods.view"), content: <PeriodsPage /> },
    ]} />
  );
}

export function LibraryDesk() {
  const { can } = usePermissions();
  const canDesk = can("library.book_issues.view");
  const canLost = can("library.lost_damaged.view");
  const canIssue = can("library.book_issues.issue");
  const canReturn = can(["library.book_issues.return", "library.book_issues.renew"]);
  const pending = useLostDamagedPending(canLost);
  // Issue and Return share one element (same key), so the undo offer and the desk log survive a change of tab.
  return (
    <ErpTabs title="Issue &" accent="return" tabs={[
      { key: "issue", label: "Issue a book", show: canDesk && (canIssue || !canReturn), content: <IssueDeskPage key="desk" mode="issue" /> },
      { key: "return", label: "Return or renew", show: canDesk && canReturn, content: <IssueDeskPage key="desk" mode="return" /> },
      { key: "lost", label: "Lost and damaged", show: canLost, count: pending, content: <LostDamagedPage key="lost" /> },
    ]} />
  );
}

export function LibraryBooks() {
  const { can } = usePermissions();
  return (
    <ErpTabs title="Library" accent="books" tabs={[
      { key: "books", label: "All books", show: can("library.books.view"), content: <CataloguePage /> },
      { key: "orders", label: "Orders and budget", show: can(["library.budgets.view", "library.purchase_orders.view"]), content: <AcquisitionsPage key="orders" section="orders" /> },
      { key: "donations", label: "Donations", show: can(["library.donations.view", "library.donations.create"]), content: <AcquisitionsPage key="donations" section="donations" /> },
      { key: "requests", label: "Teacher requests", show: can("library.book_requests.view"), content: <AcquisitionsPage key="requests" section="requests" /> },
      { key: "stock-check", label: "Stock check", show: can("library.stock_audits.view"), content: <StockCheckPage /> },
    ]} />
  );
}

export function LibraryRecords() {
  const { can } = usePermissions();
  return (
    <ErpTabs title="Library" accent="reports & settings" tabs={[
      { key: "reports", label: "Reports", show: can("library.reports.view"), content: <ReportsPage /> },
      { key: "activity", label: "Activity log", show: can("library.activity_logs.view"), content: <TransactionsPage /> },
      { key: "settings", label: "Settings", show: can("library.settings.view"), content: <SettingsPage /> },
    ]} />
  );
}
