"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import {
  AlertCircle, AlertTriangle, BookmarkCheck, Bus, ChevronRight, ClipboardList, FileBarChart, GraduationCap, HandCoins, HeartPulse, Landmark, Package,
  Search, Trophy, UserCheck, UserCog, Users, type LucideIcon,
} from "lucide-react";
import { ErpPage } from "@/components/common/ErpPage";
import { usePermissions } from "@/hooks/usePermissions";
import { useVisibleModules } from "@/hooks/useVisibleModules";
import { getReportDefinition, getReportPermission } from "@/lib/reports-config";

type Entry = { path: string; title: string; about: string; Icon: LucideIcon };
type Listed = [key: string, Icon: LucideIcon];

/** Reports by the question they answer. A key with a leading "/" is a list on its own module's page. */
const SECTIONS: { title: string; reports: Listed[] }[] = [
  { title: "Students", reports: [["students/list", Users], ["students/medical", HeartPulse], ["students/attendance", UserCheck], ["behaviour/incidents", AlertTriangle], ["/students/export", FileBarChart]] },
  { title: "Fees and accounts", reports: [["accounts/fee-collection", HandCoins], ["accounts/fees-due", AlertCircle], ["accounts/expense", Landmark]] },
  { title: "Examination", reports: [["examination/marks", ClipboardList], ["examination/result-summary", Trophy], ["academic/class-performance", GraduationCap]] },
  { title: "Staff", reports: [["/hr/directory", UserCog], ["hr/staff-attendance", UserCheck]] },
  { title: "Library, transport and store", reports: [["library/issue-return", BookmarkCheck], ["transport/student", Bus], ["inventory/stock", Package]] },
];
const ELSEWHERE: Record<string, string> = {
  "/hr/directory": "Everyone who works here, with their full profile.",
  "/students/export": "Your own student list: choose the columns and save it.",
};

export default function ReportsHubPage() {
  const { can } = usePermissions();
  const modules = useVisibleModules();
  const [wanted, setWanted] = useState("");

  const sections = useMemo(() => {
    const menu = modules.find((module) => module.id === "reports")?.sub ?? [];
    const words = wanted.toLowerCase().split(/\s+/).filter(Boolean);
    return SECTIONS.map(({ title, reports }) => ({
      title,
      reports: reports.flatMap(([key, Icon]): Entry[] => {
        if (key.startsWith("/")) {
          const page = menu.find((one) => one.path === key);
          return page ? [{ path: key, title: page.label, about: ELSEWHERE[key] ?? "", Icon }] : [];
        }
        const report = getReportDefinition(key);
        const permission = getReportPermission(key);
        return report && (!permission || can(permission)) ? [{ path: `/reports/${key}`, title: report.title, about: report.about, Icon }] : [];
      }).filter((report) => words.every((word) => `${title} ${report.title} ${report.about}`.toLowerCase().includes(word))),
    })).filter((section) => section.reports.length);
  }, [can, modules, wanted]);

  const count = sections.reduce((sum, section) => sum + section.reports.length, 0);
  const none = !count && !wanted;
  return (
    <ErpPage
      title="School" accent="Reports"
      sub={none ? "There are no reports for your role. Ask the admin if you need one." : "Open a report, choose a class or dates, and save it as Excel, PDF or CSV."}
      actions={none ? undefined : (
        <label className="erp-field__box rep-find">
          <Search size={14} aria-hidden />
          <input type="search" value={wanted} onChange={(event) => setWanted(event.target.value)} placeholder="Find a report" aria-label="Find a report" />
        </label>
      )}
    >
      {sections.map((section) => (
        <section key={section.title} className="rep-section">
          <h2>{section.title}</h2>
          <div className="rep-grid">
            {section.reports.map(({ path, title, about, Icon }) => (
              <Link key={path} href={path} className="erp-panel rep-link">
                <span className="rep-link__icon"><Icon size={18} strokeWidth={1.8} aria-hidden /></span>
                <span className="rep-link__text"><strong>{title}</strong><small>{about}</small></span>
                <ChevronRight size={16} aria-hidden className="rep-link__go" />
              </Link>
            ))}
          </div>
        </section>
      ))}
      {!count && wanted && <div className="erp-empty"><strong>No report is called “{wanted}”</strong><span>Try another word, for example fees or attendance.</span></div>}
    </ErpPage>
  );
}
