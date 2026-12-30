"use client";

/** The line at the bottom of every page that opens without signing in. */
import Link from "next/link";
import { PRODUCT_NAME } from "@/lib/public-school";
import { Symbol } from "@/components/public/Symbol";

export function PublicFooter({ className = "compact-footer" }: { className?: "compact-footer" | "site-footer" }) {
  return (
    <footer className={className}>
      <p>© {new Date().getFullYear()} <strong>{PRODUCT_NAME}</strong></p>
      <nav aria-label="Policies and help">
        <Link href="/privacy">Privacy</Link>
        <i />
        <Link href="/terms">Terms</Link>
        <i />
        <Link href="/support" className="support-link">
          Support <Symbol name="support_agent" />
        </Link>
      </nav>
    </footer>
  );
}
