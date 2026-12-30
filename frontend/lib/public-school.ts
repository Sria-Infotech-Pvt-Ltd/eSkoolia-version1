import { useEffect, useState } from "react";
import { API_BASE_URL } from "@/lib/api";

/** What anyone may see about a school before signing in. */
export interface PublicSchool {
  name: string;
  logo_url: string | null;
  brand_color: string;
  academic_year?: string;
  email?: string;
  phone?: string;
}

export const PRODUCT_NAME = process.env.NEXT_PUBLIC_SCHOOL_NAME ?? "eSkoolia";

/** The school of this address: "springdale.eskoolia.com" gives "springdale". Null on the main site and on a developer's computer. */
export function schoolSubdomain(hostname = typeof window === "undefined" ? "" : window.location.hostname): string | null {
  const parts = hostname.split(".");
  if (parts.length < 3 || parts[1] !== "eskoolia") return null;
  return ["www", "admin", "api", "app", "mail", ""].includes(parts[0]) ? null : parts[0];
}

export function usePublicSchool(): PublicSchool | null {
  const [school, setSchool] = useState<PublicSchool | null>(null);
  useEffect(() => {
    const subdomain = schoolSubdomain();
    if (!subdomain) return;
    // Without an answer the page shows the product's own name. It never blocks signing in.
    fetch(`${API_BASE_URL}/api/v1/tenancy/school-info/?subdomain=${encodeURIComponent(subdomain)}`)
      .then((r) => (r.ok ? r.json() : null)).then(setSchool).catch(() => undefined);
  }, []);
  return school;
}

/** The school year running now as 26/27: the school's own current year, or April to March when it is not known. */
export function sessionLabel(academicYear?: string, now = new Date()): string {
  const years = academicYear?.match(/\d{4}|\d{2}/g);
  if (years && years.length >= 2) return `${years[0].slice(-2)}/${years[1].slice(-2)}`;
  const first = now.getFullYear() - (now.getMonth() < 3 ? 1 : 0);
  return `${String(first).slice(2)}/${String(first + 1).slice(2)}`;
}
