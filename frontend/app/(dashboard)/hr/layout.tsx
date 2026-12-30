"use client";
import { usePathname } from "next/navigation";
import { ErpFrame } from "@/components/common/ErpPage";
import { HrToastProvider } from "@/components/hr/HrUi";

export default function HrLayout({ children }: { children: React.ReactNode }) {
  // The onboarding form lays itself out to these gaps and has its own footer bar.
  const onboarding = usePathname() === "/hr/onboard";
  return (
    <HrToastProvider>
      {onboarding
        ? <div className="min-h-full" style={{ background: "var(--page)", padding: "12px 20px 40px" }}>{children}</div>
        : <ErpFrame>{children}</ErpFrame>}
    </HrToastProvider>
  );
}
