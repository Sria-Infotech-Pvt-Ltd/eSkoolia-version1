"use client";
/**
 * Placeholder shown at /administration/documents while DOCUMENTS_STUDIO_ENABLED is off
 * (lib/administration/features.ts). Static: no data loading or API calls.
 */
import { Award, FileBadge, Printer } from "lucide-react";

const POINTS = [
  { icon: FileBadge, label: "ID card templates" },
  { icon: Award, label: "Certificate templates" },
  { icon: Printer, label: "Generate & print" },
];

export function DocumentsStudioComingSoon() {
  return (
    <div style={{ padding: "24px", background: "var(--bg-0)", height: "100%" }}>
      <section
        aria-labelledby="documents-studio-soon-title"
        style={{
          background: "var(--bg-1)",
          border: "1px solid var(--bd)",
          borderRadius: 16,
          padding: "clamp(32px, 6vw, 64px) clamp(20px, 5vw, 48px)",
          textAlign: "center",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
        }}
      >
        <div
          aria-hidden
          style={{
            width: 72,
            height: 72,
            borderRadius: 999,
            border: "1px solid var(--bd)",
            background: "var(--bg-2)",
            display: "grid",
            placeItems: "center",
            marginBottom: 20,
          }}
        >
          <FileBadge size={30} strokeWidth={1.8} color="var(--pu)" />
        </div>
        <p style={{ margin: "0 0 10px", fontSize: 11, fontWeight: 700, letterSpacing: "0.12em", textTransform: "uppercase", color: "var(--ink-3)" }}>
          Administration · Documents Studio
        </p>
        <h1
          id="documents-studio-soon-title"
          style={{ margin: 0, fontSize: "clamp(28px, 4.5vw, 40px)", lineHeight: 1.15, fontWeight: 700, letterSpacing: "-0.02em", color: "var(--ink)", fontFamily: '"Playfair Display", Georgia, serif' }}
        >
          Documents Studio{" "}
          <span style={{ fontStyle: "italic", fontWeight: 400, color: "var(--pu)" }}>Coming Soon</span>
        </h1>
        <p style={{ margin: "14px 0 0", fontSize: 14, lineHeight: 1.6, color: "var(--ink-3)", maxWidth: 520 }}>
          ID card and certificate design, generation and printing are being improved and will be available soon.
        </p>
        <ul style={{ listStyle: "none", padding: 0, margin: "24px 0 0", display: "flex", flexWrap: "wrap", justifyContent: "center", gap: 10 }}>
          {POINTS.map(({ icon: Icon, label }) => (
            <li
              key={label}
              style={{ display: "inline-flex", alignItems: "center", gap: 8, padding: "8px 14px", borderRadius: 999, background: "var(--bg-2)", border: "1px solid var(--bd)", fontSize: 12.5, fontWeight: 600, color: "var(--ink-2)" }}
            >
              <Icon size={14} strokeWidth={1.9} color="var(--pu)" aria-hidden />
              {label}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
