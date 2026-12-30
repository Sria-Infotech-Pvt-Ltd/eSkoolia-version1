"use client";

/** Old address. Staff profiles now open from the staff list; one's own is under My Account. */
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { usePermissions } from "@/hooks/usePermissions";

export default function StaffProfilePage() {
  const router = useRouter();
  const { me, can } = usePermissions();
  const target = me && (can("human_resource.staff.view") ? "/hr/directory" : "/account");
  useEffect(() => { if (target) router.replace(target); }, [target, router]);
  return null;
}
