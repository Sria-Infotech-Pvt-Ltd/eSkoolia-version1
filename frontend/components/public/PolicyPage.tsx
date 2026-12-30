"use client";

/** Frame for the privacy, terms and support pages: heading, sections, and the school's own contact details. */
import Link from "next/link";
import { ArrowLeft, Mail, Phone } from "lucide-react";
import { PRODUCT_NAME, usePublicSchool, type PublicSchool } from "@/lib/public-school";
import { PublicFooter } from "./PublicFooter";

export interface PolicySection { title: string; text?: string[]; points?: string[] }

export function SchoolContact({ school }: { school: PublicSchool | null }) {
  const row: React.CSSProperties = { display: "flex", alignItems: "center", gap: 8, color: "var(--pu)", textDecoration: "none", fontWeight: 600 };
  if (!school?.email && !school?.phone) return <p style={{ margin: 0 }}>Please contact {school?.name ?? "your school"}&apos;s office.</p>;
  return (
    <div style={{ display: "grid", gap: 8 }}>
      <strong>{school.name}</strong>
      {school.email && <a href={`mailto:${school.email}`} style={row}><Mail size={15} /> {school.email}</a>}
      {school.phone && <a href={`tel:${school.phone}`} style={row}><Phone size={15} /> {school.phone}</a>}
    </div>
  );
}

export function PolicyPage({ title, intro, updated, sections }: { title: string; intro: string; updated?: string; sections: PolicySection[] }) {
  const school = usePublicSchool();
  return (
    <div style={{ minHeight: "100vh", display: "flex", flexDirection: "column", background: "var(--bg-0)", color: "var(--ink-1)", fontFamily: "var(--font-sans, system-ui, sans-serif)" }}>
      <header style={{ background: "var(--bg-1)", borderBottom: "1px solid var(--bd)" }}>
        <div style={{ maxWidth: 820, margin: "0 auto", padding: "14px 20px", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
          <strong style={{ fontSize: 16 }}>{school?.name ?? PRODUCT_NAME}</strong>
          <Link href="/login" style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 13.5, fontWeight: 600, color: "var(--pu)", textDecoration: "none" }}>
            <ArrowLeft size={15} /> Back to sign in
          </Link>
        </div>
      </header>
      <main style={{ flex: 1, width: "100%", maxWidth: 820, margin: "0 auto", padding: "32px 20px 48px", fontSize: 15, lineHeight: 1.65 }}>
        <h1 style={{ fontSize: 28, margin: "0 0 8px" }}>{title}</h1>
        {updated && <p style={{ margin: "0 0 16px", fontSize: 13, color: "var(--ink-3)" }}>Last updated: {updated}</p>}
        <p style={{ margin: "0 0 8px", color: "var(--ink-2)" }}>{intro}</p>
        {sections.map((s) => (
          <section key={s.title} style={{ marginTop: 26 }}>
            <h2 style={{ fontSize: 18, margin: "0 0 8px" }}>{s.title}</h2>
            {s.text?.map((t) => <p key={t} style={{ margin: "0 0 10px", color: "var(--ink-2)" }}>{t}</p>)}
            {s.points && <ul style={{ margin: 0, paddingLeft: 20, listStyle: "disc", color: "var(--ink-2)", display: "grid", gap: 5 }}>{s.points.map((t) => <li key={t}>{t}</li>)}</ul>}
          </section>
        ))}
        <section style={{ marginTop: 30, padding: "16px 18px", background: "var(--bg-1)", border: "1px solid var(--bd)", borderRadius: 14 }}>
          <h2 style={{ fontSize: 16, margin: "0 0 8px" }}>Contact</h2>
          <SchoolContact school={school} />
        </section>
      </main>
      <PublicFooter />
    </div>
  );
}
