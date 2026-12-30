"use client";
import { FileText, Table2 } from "lucide-react";
import { ErpPage } from "@/components/common/ErpPage";
import { ToastContainer, useToast } from "@/components/common/Toast";

import { useEffect, useMemo, useRef, useState } from "react";
import { ConfirmationModal } from "@/components/common/ConfirmationModal";
import { apiRequestWithRefresh } from "@/lib/api-auth";
import { escapeHtml, headerHtml, loadPrintBranding, openPrintWindow } from "@/lib/document-branding";

type ApiList<T> = T[] | { results?: T[] };

type StudentRow = {
  id: number;
  admission_no: string;
  roll_no?: string;
  first_name: string;
  last_name?: string;
  gender?: "male" | "female" | "other";
  date_of_birth?: string | null;
  current_class?: number | null;
  current_section?: number | null;
  is_disabled: boolean;
  is_active: boolean;
};

type SchoolClass = { id: number; name?: string; class_name?: string };
type Section = { id: number; school_class: number; name?: string; section_name?: string };
type PaginatedResponse<T> = { results: T[]; next: string | null; previous?: string | null };
type ExportFormat = "csv" | "pdf";

type ColumnKey =
  | "sl"
  | "admission_no"
  | "roll_no"
  | "name"
  | "class_section"
  | "gender"
  | "date_of_birth"
  | "status";

type ColumnDefinition = { key: ColumnKey; label: string; defaultChecked: boolean };
type ExportRow = Record<ColumnKey, string>;

const COLUMN_DEFINITIONS: ColumnDefinition[] = [
  { key: "sl", label: "SL", defaultChecked: true },
  { key: "admission_no", label: "ID", defaultChecked: true },
  { key: "roll_no", label: "Roll No", defaultChecked: true },
  { key: "name", label: "Name", defaultChecked: true },
  { key: "class_section", label: "Class (Section)", defaultChecked: true },
  { key: "gender", label: "Gender", defaultChecked: true },
  { key: "date_of_birth", label: "Date Of Birth", defaultChecked: false },
  { key: "status", label: "Status", defaultChecked: true },
];

function listData<T>(value: ApiList<T>): T[] {
  return Array.isArray(value) ? value : value.results || [];
}

async function apiGet<T>(path: string): Promise<T> {
  return apiRequestWithRefresh<T>(path, { headers: { "Content-Type": "application/json" } });
}

function toRelativeApiPath(url: string) {
  try {
    const parsed = new URL(url);
    return `${parsed.pathname}${parsed.search}`;
  } catch {
    return url;
  }
}

function isPaginatedResponse<T>(value: unknown): value is PaginatedResponse<T> {
  return !!value && typeof value === "object" && "results" in value && "next" in value;
}

function sanitizeIdInput(value: string) {
  const trimmed = value.trim();
  return /^\d+$/.test(trimmed) && Number(trimmed) > 0 ? trimmed : "";
}

function normalizeClassLabel(label: string, id: number) {
  const trimmed = label.trim();
  if (!trimmed) return String(id);
  if (/^\d+$/.test(trimmed)) return trimmed;
  if (/^class\s*\d+$/i.test(trimmed)) return trimmed.replace(/[^\d]/g, "");
  return trimmed;
}

function isClassOptionValid(row: SchoolClass) {
  if (!Number.isInteger(row.id) || row.id <= 0) return false;
  const label = String(row.class_name || row.name || "").trim();
  if (!label) return false;
  if (/[<>]/.test(label)) return false;
  if (/^(adc|undefined|null|nan)$/i.test(label)) return false;
  return true;
}

async function fetchAllStudents(filters: { classId?: string; sectionId?: string; status?: "active" | "inactive" | "all" }): Promise<StudentRow[]> {
  const aggregated: StudentRow[] = [];
  const params = new URLSearchParams({ page: "1", page_size: "200" });
  if (filters.classId) params.set("class", filters.classId);
  if (filters.sectionId) params.set("section", filters.sectionId);
  if (filters.status === "active") params.set("is_active", "true");
  if (filters.status === "inactive") params.set("is_active", "false");

  let nextPath: string | null = `/api/v1/students/students/?${params.toString()}`;

  while (nextPath) {
    const payload: ApiList<StudentRow> | PaginatedResponse<StudentRow> =
      await apiGet<ApiList<StudentRow> | PaginatedResponse<StudentRow>>(nextPath);
    if (isPaginatedResponse<StudentRow>(payload)) {
      aggregated.push(...(payload.results || []));
      nextPath = payload.next ? toRelativeApiPath(payload.next) : null;
      continue;
    }

    return listData(payload);
  }

  return aggregated;
}

const PREVIEW = 15;

function fullName(row: StudentRow) {
  return `${row.first_name || ""} ${row.last_name || ""}`.trim() || "-";
}

function formatDate(value?: string | null) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString();
}

function escapeCsvValue(value: string) {
  const escaped = value.replace(/"/g, '""');
  return `"${escaped}"`;
}

export function StudentExportPanel() {
  const [students, setStudents] = useState<StudentRow[]>([]);
  const [classes, setClasses] = useState<SchoolClass[]>([]);
  const [sections, setSections] = useState<Section[]>([]);

  const [classId, setClassId] = useState("");
  const [sectionId, setSectionId] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "inactive">("all");

  const [loading, setLoading] = useState(true);
  const [generatingFormat, setGeneratingFormat] = useState<ExportFormat | null>(null);
  const [confirmFormat, setConfirmFormat] = useState<ExportFormat | null>(null);
  const [error, setError] = useState("");
  const { toasts, removeToast, success } = useToast();

  const [selectedColumns, setSelectedColumns] = useState<ColumnKey[]>(
    COLUMN_DEFINITIONS.filter((column) => column.defaultChecked).map((column) => column.key),
  );

  const validClasses = useMemo(() => classes.filter(isClassOptionValid), [classes]);
  const classMap = useMemo(
    () => new Map(validClasses.map((item) => [item.id, normalizeClassLabel(String(item.name || item.class_name || ""), item.id)])),
    [validClasses],
  );
  const sectionMap = useMemo(
    () => new Map(sections.map((item) => [item.id, String(item.name || item.section_name || "").trim() || `Section ${item.id}`])),
    [sections],
  );

  const selectedColumnDefs = useMemo(
    () => COLUMN_DEFINITIONS.filter((column) => selectedColumns.includes(column.key)),
    [selectedColumns],
  );

  const exportRows = useMemo<ExportRow[]>(() => {
    return students.map((row, index) => {
      const className = classMap.get(row.current_class || 0) || "-";
      const sectionName = sectionMap.get(row.current_section || 0) || "-";
      return {
        sl: String(index + 1),
        admission_no: row.admission_no || "-",
        roll_no: row.roll_no || "-",
        name: fullName(row),
        class_section: `${className} (${sectionName})`,
        gender: row.gender ? row.gender[0].toUpperCase() + row.gender.slice(1) : "-",
        date_of_birth: formatDate(row.date_of_birth) || "-",
        status: row.is_active ? (row.is_disabled ? "Disabled" : "Active") : "Inactive",
      };
    });
  }, [students, classMap, sectionMap]);

  const filteredSections = useMemo(() => sections.filter((item) => Number(item.school_class) === Number(classId)), [sections, classId]);
  const readyCount = exportRows.length;

  const loadBaseMeta = async () => {
    const [classData, sectionData] = await Promise.all([
      apiGet<ApiList<SchoolClass>>("/api/v1/core/classes/?page_size=1000"),
      apiGet<ApiList<Section>>("/api/v1/core/sections/?page_size=1000"),
    ]);
    setClasses(listData(classData));
    setSections(listData(sectionData));
  };

  useEffect(() => {
    loadBaseMeta().catch(() => setError("The classes could not be loaded. Reload the page to try again."));
  }, []);

  // The count and the first rows follow the filters by themselves. A slow answer to an earlier choice is dropped.
  const latest = useRef(0);
  useEffect(() => {
    const ticket = ++latest.current;
    setLoading(true);
    setError("");
    fetchAllStudents({ classId: classId || undefined, sectionId: sectionId || undefined, status: statusFilter })
      .then((rows) => { if (ticket === latest.current) setStudents(rows); })
      .catch(() => { if (ticket === latest.current) { setStudents([]); setError("Unable to load students for export."); } })
      .finally(() => { if (ticket === latest.current) setLoading(false); });
  }, [classId, sectionId, statusFilter]);

  const toggleColumn = (key: ColumnKey) => {
    setSelectedColumns((prev) => {
      if (prev.includes(key)) {
        if (prev.length === 1) return prev;
        return prev.filter((item) => item !== key);
      }
      return [...prev, key];
    });
  };

  const buildCsv = () => {
    const header = selectedColumnDefs.map((column) => column.label);
    const lines = [
      header.map(escapeCsvValue).join(","),
      ...exportRows.map((row) => selectedColumnDefs.map((column) => escapeCsvValue(row[column.key])).join(",")),
    ];

    const blob = new Blob([`\uFEFF${lines.join("\n")}`], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "all-students-export.csv";
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const buildPdf = async () => {
    const popup = window.open("", "_blank", "width=1200,height=800");
    if (!popup) {
      throw new Error("Popup blocked. Allow popups to export PDF.");
    }
    const branding = await loadPrintBranding();
    const headingHtml = selectedColumnDefs.map((column) => `<th>${column.label}</th>`).join("");
    const rowsHtml = exportRows
      .map((row) => {
        const cells = selectedColumnDefs.map((column) => `<td>${escapeHtml(row[column.key])}</td>`).join("");
        return `<tr>${cells}</tr>`;
      })
      .join("");

    const html = `
      <!doctype html>
      <html>
      <head>
        <meta charset="utf-8" />
        <title>All Student Export</title>
        <style>
          @page { size: A4 landscape; margin: 10mm; }
          body { font-family: Arial, sans-serif; margin: 0; }
          thead { display: table-header-group; }
          tr { break-inside: avoid; }
          h2 { margin: 0 0 12px; }
          table { width: 100%; border-collapse: collapse; font-size: 12px; }
          th, td { border: 1px solid #d1d5db; padding: 6px; text-align: left; }
          th { background: #f3f4f6; }
          .notice { margin-bottom: 10px; color: #374151; font-size: 12px; }
        </style>
      </head>
      <body>
        ${headerHtml(branding)}
        <h2>All Student Export</h2>
        <div class="notice">Export contains sensitive student information.</div>
        <table>
          <thead>
            <tr>${headingHtml}</tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </body>
      </html>
    `;

    openPrintWindow(html, popup);
  };

  const executeExport = async (format: ExportFormat) => {
    if (!exportRows.length) {
      setError("No student data available to export.");
      return;
    }

    setGeneratingFormat(format);
    setError("");

    try {
      if (format === "csv") {
        buildCsv();
        success("CSV exported successfully.");
      } else {
        await buildPdf();
        success("PDF export opened. Use Save as PDF in print dialog.");
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : "Export failed.";
      setError(message);
    } finally {
      setGeneratingFormat(null);
      setConfirmFormat(null);
    }
  };

  const openConfirm = (format: ExportFormat) => {
    if (!exportRows.length) {
      setError("No student data available to export.");
      return;
    }
    setConfirmFormat(format);
  };

  const busy = loading;
  return (
    <ErpPage
      title="Student" accent="Export" sub="Choose who and which columns, look at the first rows, then save the list."
      actions={
        <>
          <button type="button" className="erp-btn" disabled={busy || !readyCount || generatingFormat !== null} onClick={() => openConfirm("csv")}><Table2 size={13} aria-hidden /> {generatingFormat === "csv" ? "Preparing…" : "Save as CSV"}</button>
          <button type="button" className="erp-btn erp-btn--primary" disabled={busy || !readyCount || generatingFormat !== null} onClick={() => openConfirm("pdf")}><FileText size={13} aria-hidden /> {generatingFormat === "pdf" ? "Preparing…" : "Save as PDF"}</button>
        </>
      }
    >
      <section className="erp-panel erp-panel--pad rep-filters" aria-label="Filters">
        <div className="rep-filters__row">
          <label className="erp-field" htmlFor="student-export-class">
            <span>Class</span>
            <select id="student-export-class" value={classId} data-on={classId || undefined} onChange={(e) => { setClassId(sanitizeIdInput(e.target.value)); setSectionId(""); }}>
              <option value="">All classes</option>
              {validClasses.map((row) => <option key={row.id} value={row.id}>{normalizeClassLabel(String(row.name || row.class_name || ""), row.id)}</option>)}
            </select>
          </label>
          <label className="erp-field" htmlFor="student-export-section">
            <span>Section</span>
            <select id="student-export-section" value={sectionId} data-on={sectionId || undefined} disabled={!classId} onChange={(e) => setSectionId(sanitizeIdInput(e.target.value))}>
              <option value="">{classId ? "All sections" : "Choose a class first"}</option>
              {filteredSections.map((row) => <option key={row.id} value={row.id}>{String(row.name || row.section_name || "").trim() || `Section ${row.id}`}</option>)}
            </select>
          </label>
          <label className="erp-field" htmlFor="student-export-status">
            <span>Status</span>
            <select id="student-export-status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}>
              <option value="all">All</option>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
          </label>
          <p className="rep-list__count rep-filters__end" aria-live="polite">{busy ? "Counting…" : <><strong>{readyCount.toLocaleString("en-IN")}</strong>&nbsp;{readyCount === 1 ? "student" : "students"} ready</>}</p>
        </div>
        <fieldset className="rep-filters__more rep-picks">
          <legend>Columns</legend>
          {COLUMN_DEFINITIONS.map((column) => (
            <label key={column.key}>
              <input type="checkbox" checked={selectedColumns.includes(column.key)} disabled={selectedColumns.length === 1 && selectedColumns.includes(column.key)} onChange={() => toggleColumn(column.key)} />
              {column.label}
            </label>
          ))}
        </fieldset>
      </section>

      {error && <p role="alert" className="erp-notice">{error}</p>}

      <section className="erp-panel rep-list" aria-label="First rows of the list">
        {readyCount > 0 ? (
          <>
            <div className="rep-scroll" aria-busy={busy} tabIndex={0} role="region" aria-label="First rows">
              <table className="erp-table">
                <thead><tr>{selectedColumnDefs.map((column) => <th key={column.key} scope="col">{column.label}</th>)}</tr></thead>
                <tbody>
                  {exportRows.slice(0, PREVIEW).map((row) => (
                    <tr key={row.sl}>{selectedColumnDefs.map((column) => <td key={column.key}>{column.key === "name" ? <strong className="rep-name">{row.name}</strong> : row[column.key]}</td>)}</tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="rep-list__note">{readyCount > PREVIEW ? `The first ${PREVIEW} of ${readyCount.toLocaleString("en-IN")} students. The file holds all of them.` : "This is the whole list."} It holds personal details: share it with care.</p>
          </>
        ) : (
          <div className="rep-empty" role="status">
            {busy ? <span className="rep-wait" aria-label="Loading"><i /><i /><i /><i /><i /></span> : <><strong>No student matches</strong><span>Choose another class or status.</span></>}
          </div>
        )}
      </section>

      <ConfirmationModal
        isOpen={confirmFormat !== null} variant="primary" title="Save the student list?"
        message={`The file holds personal details of ${readyCount.toLocaleString("en-IN")} ${readyCount === 1 ? "student" : "students"}. Share it with care.`}
        confirmLabel="Save" loadingLabel="Preparing…" isConfirming={generatingFormat !== null}
        onCancel={() => setConfirmFormat(null)} onConfirm={() => { if (confirmFormat) void executeExport(confirmFormat); }}
      />
      <ToastContainer toasts={toasts} onRemove={removeToast} />
    </ErpPage>
  );
}
