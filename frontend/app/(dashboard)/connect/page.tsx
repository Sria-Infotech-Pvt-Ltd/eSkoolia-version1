"use client";

import { ConnectPage } from "@/components/connect/ConnectPage";
import { SchoolAdminOnly } from "@/components/settings/SchoolAdminOnly";

export default function Page() {
  return <SchoolAdminOnly title="Connect with" accent="eSkoolia"><ConnectPage side="school" /></SchoolAdminOnly>;
}
