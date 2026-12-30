"use client";
import { ErpTitle } from "@/components/common/ErpPage";
import { ErpSwitch } from "@/components/common/ErpSwitch";

import { useEffect, useState } from "react";
import { useAdminTabScrollReset } from "@/components/administration/useAdminTabScrollReset";
import { UserSearch, AlertCircle, Phone } from "lucide-react";
import { VisitorBookPanel } from "@/components/administration/VisitorBookPanel";
import { ComplaintPanel } from "@/components/administration/ComplaintPanel";
import { PhoneCallLogPanel } from "@/components/administration/PhoneCallLogPanel";

const TABS = [
  { id: "visitors",   label: "Visitor Book",  icon: UserSearch  },
  { id: "complaints", label: "Complaints",    icon: AlertCircle },
  { id: "calls",      label: "Phone Calls",   icon: Phone       },
] as const;

type TabId = (typeof TABS)[number]["id"];

export default function CommunicationHubPage() {
  const [active, setActive] = useState<TabId>("visitors");
  const contentRef = useAdminTabScrollReset(active);

  // Notifications open the tab they are about.
  useEffect(() => {
    const wanted = new URLSearchParams(window.location.search).get("tab");
    if (TABS.some((t) => t.id === wanted)) setActive(wanted as TabId);
  }, []);

  return (
    <div className="erp-frame erp-frame--solo">
      <ErpTitle title="Communication Hub" sub="Visitors, complaints and phone calls at the front desk"
        tabs={<ErpSwitch label="Communication Hub" options={TABS} value={active} onChange={setActive} />} />

      <div ref={contentRef}>
        {active === "visitors"   && <VisitorBookPanel />}
        {active === "complaints" && <ComplaintPanel />}
        {active === "calls"      && <PhoneCallLogPanel />}
      </div>

    </div>
  );
}
