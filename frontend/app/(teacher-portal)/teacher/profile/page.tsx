"use client";

/** Teacher Portal: the signed-in person's own staff record (/api/v1/hr/staff/me/). */
import { ErpTitle } from "@/components/common/ErpPage";
import { StaffProfile } from "@/components/hr/StaffProfile";

export default function TeacherProfilePage() {
  return (
    <div className="erp-frame erp-frame--solo">
      <ErpTitle title="My Profile" sub="Your details, classes, attendance, leave and documents." />
      <StaffProfile />
    </div>
  );
}
