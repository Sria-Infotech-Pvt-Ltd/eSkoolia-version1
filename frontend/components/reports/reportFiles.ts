import { FileSpreadsheet, FileText, Table2 } from "lucide-react";
import { apiRequestWithRefreshResponse } from "@/lib/api-auth";
import { downloadFile } from "@/lib/api/super-admin/billing";

/** The three files every report can be saved as. */
export const FILES = [
  { format: "excel", ending: "xlsx", label: "Excel", hint: "With real numbers and dates", Icon: FileSpreadsheet },
  { format: "pdf", ending: "pdf", label: "PDF", hint: "To print, with the school's header", Icon: FileText },
  { format: "csv", ending: "csv", label: "CSV", hint: "For other programs", Icon: Table2 },
] as const;
export type ReportFile = (typeof FILES)[number];

/** Saves a report as a file, under the name the server gives it. `path` is the report with its filters. */
export async function saveReport(path: string, file: ReportFile, name: string) {
  const response = await apiRequestWithRefreshResponse(`${path}${path.includes("?") ? "&" : "?"}export=${file.format}`);
  const given = /filename="?([^";]+)"?/i.exec(response.headers.get("content-disposition") ?? "")?.[1];
  downloadFile(await response.blob(), given ?? `${name}.${file.ending}`);
}
