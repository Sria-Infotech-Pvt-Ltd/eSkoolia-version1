"use client";

import { signOut } from "@/lib/sign-out";
import { useMemo, useState } from "react";
import { usePathname } from "next/navigation";
import { BackButton } from "@/components/common/BackButton";
import { usePermissions } from "@/hooks/usePermissions";

function getInitialsFromName(name: string): string {
  const words = name
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  if (words.length === 0) return "U";
  if (words.length === 1) return words[0].slice(0, 1).toUpperCase();

  return `${words[0].slice(0, 1)}${words[words.length - 1].slice(0, 1)}`.toUpperCase();
}

export function Topbar({ onMenuToggle, mobileMenuOpen }: { onMenuToggle?: () => void; mobileMenuOpen?: boolean }) {
  const pathname = usePathname();
  const [loggingOut, setLoggingOut] = useState(false);
  const { me: currentUser } = usePermissions();
  const showBackButton = pathname !== "/dashboard";

  const currentUserLabel = useMemo(() => {
    const first = String(currentUser?.first_name || "").trim();
    const last = String(currentUser?.last_name || "").trim();
    const username = String(currentUser?.username || "").trim();
    const fullName = `${first} ${last}`.trim();

    if (fullName) return fullName;
    if (username) return username;
    return "Admin";
  }, [currentUser]);

  // Bug #10: avatar initial must reflect the same name shown next to it.
  const currentUserInitials = useMemo(() => {
    return getInitialsFromName(currentUserLabel);
  }, [currentUserLabel]);

  const handleLogout = async () => {
    if (loggingOut) return;

    setLoggingOut(true);
    await signOut();
  };

  return (
    <header
      className="shrink-0"
      style={{
        height: 64,
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        padding: "0 18px",
        borderBottom: "1px solid #ececf2",
        background: "#ffffff",
        zIndex: 40,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", minWidth: 0, gap: 6 }}>
        {onMenuToggle && (
          <button
            className="topbar-hamburger"
            onClick={onMenuToggle}
            aria-label={mobileMenuOpen ? "Close navigation menu" : "Open navigation menu"}
          >
            {mobileMenuOpen ? (
              <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <line x1="4" y1="4" x2="16" y2="16" /><line x1="16" y1="4" x2="4" y2="16" />
              </svg>
            ) : (
              <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <line x1="3" y1="6" x2="17" y2="6" /><line x1="3" y1="10" x2="17" y2="10" /><line x1="3" y1="14" x2="17" y2="14" />
              </svg>
            )}
          </button>
        )}
        {showBackButton ? <BackButton /> : null}
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <button
          onClick={handleLogout}
          disabled={loggingOut}
          style={{
            border: "1px solid var(--line)",
            background: "transparent",
            borderRadius: 8,
            padding: "6px 10px",
            cursor: loggingOut ? "not-allowed" : "pointer",
            color: "var(--text)",
            fontSize: 13,
          }}
        >
          {loggingOut ? "Logging out..." : "Logout"}
        </button>
        <span className="topbar-username-text" style={{ fontSize: 13, color: "var(--text-muted)" }}>{currentUserLabel}</span>
        <div
          style={{
            width: 34,
            height: 34,
            borderRadius: 999,
            background: "var(--primary)",
            color: "#fff",
            display: "grid",
            placeItems: "center",
            fontWeight: 700,
          }}
        >
          {currentUserInitials}
        </div>
      </div>
    </header>
  );
}
