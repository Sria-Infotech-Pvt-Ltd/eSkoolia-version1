"use client";
import { ErpTitle } from "@/components/common/ErpPage";
import { ErpSwitch } from "@/components/common/ErpSwitch";

import { useState } from "react";
import { useAdminTabScrollReset } from "@/components/administration/useAdminTabScrollReset";
import { Settings, BookMarked } from "lucide-react";
import { usePermissions } from "@/hooks/usePermissions";
import { AdminSetupPanel } from "@/components/administration/AdminSetupPanel";
import { StudentCategoryManagerPanel } from "@/components/students/StudentCategoryManagerPanel";

const TABS = [
  { id: "admin-setup",        label: "Admin Setup",       icon: Settings,   permission: "admin_section.admin_setup.view"     },
  { id: "student-categories", label: "Student Categories", icon: BookMarked, permission: "student_info.student_category.view" },
] as const;

type TabId = (typeof TABS)[number]["id"];

export default function SystemConfigPage() {
  const [active, setActive] = useState<TabId>("admin-setup");
  const contentRef = useAdminTabScrollReset(active);
  const { can } = usePermissions();
  const tabs = TABS.filter((tab) => can(tab.permission));

  return (
    <div className="erp-frame erp-frame--solo">
      <ErpTitle title="System Config" sub="Lists used across Administration, and student categories"
        tabs={<ErpSwitch label="System Config" options={tabs} value={active} onChange={setActive} />} />

      <div ref={contentRef}>
        {active === "admin-setup"        && <AdminSetupPanel />}
        {active === "student-categories" && <StudentCategoryManagerPanel />}
      </div>

    </div>
  );
}
