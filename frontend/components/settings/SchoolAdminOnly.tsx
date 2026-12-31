"use client";

import type { ReactNode } from "react";
import { ErpPage } from "@/components/common/ErpPage";
import { usePermissions } from "@/hooks/usePermissions";
import { isSchoolAdminAccount } from "@/lib/portal-modules";

/** Pages between the school's admin account and eSkoolia. The server refuses everyone else too. */
export function SchoolAdminOnly({ title, accent, children }: { title: string; accent: string; children: ReactNode }) {
  const { me } = usePermissions();
  if (!me) return <p className="msg-quiet">Loading…</p>;
  if (isSchoolAdminAccount(me)) return <>{children}</>;
  return (
    <ErpPage title={title} accent={accent}>
      <div className="erp-empty"><strong>Only the school&apos;s admin account can open this page.</strong>{me.is_superuser ? "As super user, use Billing and Messages in School Tenancy." : "Please ask your school's admin."}</div>
    </ErpPage>
  );
}
