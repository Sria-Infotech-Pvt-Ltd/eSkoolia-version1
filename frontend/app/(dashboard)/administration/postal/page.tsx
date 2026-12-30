"use client";
import { ErpTitle } from "@/components/common/ErpPage";
import { ErpSwitch } from "@/components/common/ErpSwitch";

import { useEffect, useState } from "react";
import { useAdminTabScrollReset } from "@/components/administration/useAdminTabScrollReset";
import { Mail, Send } from "lucide-react";
import { PostalReceivePanel } from "@/components/administration/PostalReceivePanel";
import { PostalDispatchPanel } from "@/components/administration/PostalDispatchPanel";

const TABS = [
  { id: "receive",  label: "Postal Received",   icon: Mail },
  { id: "dispatch", label: "Postal Dispatched",  icon: Send },
] as const;

type TabId = (typeof TABS)[number]["id"];

export default function PostalManagementPage() {
  const [active, setActive] = useState<TabId>("receive");

  // Older links open the tab they are about.
  useEffect(() => {
    const wanted = new URLSearchParams(window.location.search).get("tab");
    if (TABS.some((tab) => tab.id === wanted)) setActive(wanted as TabId);
  }, []);
  const contentRef = useAdminTabScrollReset(active);

  return (
    <div className="erp-frame erp-frame--solo">
      <ErpTitle title="Postal Records" sub="Letters and parcels received and sent"
        tabs={<ErpSwitch label="Postal Records" options={TABS} value={active} onChange={setActive} />} />

      <div ref={contentRef}>
        {active === "receive"  && <PostalReceivePanel />}
        {active === "dispatch" && <PostalDispatchPanel />}
      </div>

    </div>
  );
}
