"use client";

import { PlanPanel } from "@/components/settings/PlanPanel";
import { SchoolAdminOnly } from "@/components/settings/SchoolAdminOnly";

export default function Page() {
  return <SchoolAdminOnly title="Plan and" accent="billing"><PlanPanel /></SchoolAdminOnly>;
}
