import type { Metadata } from "next";
import Link from "next/link";
import { BrandLogo } from "@/components/common/BrandLogo";

export const metadata: Metadata = { title: "Page not found" };

/** Shown for an address that does not exist, instead of a dead end. /home sends each person to their own portal. */
export default function NotFound() {
  return (
    <main style={{ minHeight: "100vh", display: "grid", placeItems: "center", padding: 24, background: "var(--bg-0)", color: "var(--ink-1)", textAlign: "center" }}>
      <div style={{ maxWidth: 420, display: "grid", gap: 14, justifyItems: "center" }}>
        <BrandLogo />
        <h1 style={{ margin: "10px 0 0", fontSize: 24 }}>This page does not exist</h1>
        <p style={{ margin: 0, color: "var(--ink-2)", lineHeight: 1.6 }}>The address may be mistyped, or the page may have moved. Nothing you saved is lost.</p>
        <Link href="/home" style={{ marginTop: 6, padding: "11px 20px", borderRadius: 10, background: "var(--pu)", color: "var(--bg-1)", fontWeight: 700, textDecoration: "none" }}>Go to my home page</Link>
      </div>
    </main>
  );
}
