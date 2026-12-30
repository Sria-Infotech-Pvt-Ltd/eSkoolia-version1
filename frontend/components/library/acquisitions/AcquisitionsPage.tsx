"use client";

import { useState } from "react";
import { ErpPage } from "@/components/common/ErpPage";
import { usePermissions } from "@/hooks/usePermissions";
import { SkeletonRows, StateBox, useToast } from "../catalogue/ui";
import { BudgetCard } from "./BudgetCard";
import { DonationsSection } from "./DonationsSection";
import { PurchaseOrdersSection } from "./PurchaseOrdersSection";
import { RequestsSection } from "./RequestsSection";

type Section = "orders" | "donations" | "requests";

const SECTIONS: Record<Section, { codes: string[]; sub: string }> = {
  orders: { codes: ["library.budgets.view", "library.purchase_orders.view"], sub: "The year's budget and every order placed with a vendor" },
  donations: { codes: ["library.donations.view", "library.donations.create"], sub: "Books given to the library, with a receipt for each donor" },
  requests: { codes: ["library.book_requests.view"], sub: "Titles teachers asked the library to buy" },
};

export function AcquisitionsPage({ section }: { section: Section }) {
  const { me, can } = usePermissions();
  // Bumped after any purchase order change so the budget card reloads its totals.
  const [refreshKey, setRefreshKey] = useState(0);
  const { show, node: toastNode } = useToast();

  if (!me) {
    return (
      <Shell sub={SECTIONS[section].sub}>
        <SkeletonRows rows={6} columns={6} />
      </Shell>
    );
  }
  if (!can(SECTIONS[section].codes)) {
    return (
      <Shell sub={SECTIONS[section].sub}>
        <StateBox title="You do not have access to acquisitions">
          Ask an administrator to give your role the library budgets, purchase orders, donations or book requests permission.
        </StateBox>
      </Shell>
    );
  }

  const changed = (message: string, tone: "ok" | "danger" = "ok") => {
    show(message, tone);
    setRefreshKey((n) => n + 1);
  };

  return (
    <Shell sub={SECTIONS[section].sub}>
      {section === "orders" ? (
        <>
          {can("library.budgets.view") ? <BudgetCard canManage={can("library.budgets.manage")} refreshKey={refreshKey} onSaved={(message) => show(message)} /> : null}
          <PurchaseOrdersSection can={can} refreshKey={refreshKey} onChanged={changed} />
        </>
      ) : null}
      {section === "donations" ? <DonationsSection can={can} onChanged={(message, tone) => show(message, tone ?? "ok")} /> : null}
      {section === "requests" ? <RequestsSection can={can} onChanged={(message, tone) => show(message, tone ?? "ok")} /> : null}
      {toastNode}
    </Shell>
  );
}

function Shell({ children, sub }: { children: React.ReactNode; sub: string }) {
  return (
    <ErpPage title="Library" accent="acquisitions" sub={sub}>
      {children}
    </ErpPage>
  );
}
