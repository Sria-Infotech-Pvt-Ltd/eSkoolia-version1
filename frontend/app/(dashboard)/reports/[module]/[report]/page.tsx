"use client";

import { Suspense } from "react";
import ReportExplorer from "@/components/reports/ReportExplorer";
import ReportNotFound from "@/components/reports/ReportNotFound";
import { getReportDefinition } from "@/lib/reports-config";

export default function ModuleReportPage({ params }: { params: { module: string; report: string } }) {
  const definition = getReportDefinition(`${params.module}/${params.report}`);
  if (!definition) return <ReportNotFound title="Report" />;
  // The key gives each report a fresh start: no filters are carried from one report to the next.
  return <Suspense><ReportExplorer key={definition.key} definition={definition} /></Suspense>;
}
