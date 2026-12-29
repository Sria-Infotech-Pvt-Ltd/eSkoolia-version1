"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { apiRequestWithRefresh, apiRequestWithRefreshResponse } from "@/lib/api-auth";
import { downloadFile } from "@/lib/api/super-admin/billing";
import { reportCell, type ReportColumn } from "@/lib/report-cell";
import type { ReportDefinition, ReportFilterField } from "@/lib/reports-config";

type ReportResponse = {
  count: number;
  page: number;
  page_size: number;
  total_pages: number;
  columns: ReportColumn[];
  /** The money column added up over every row found, not only this page. */
  total: string | null;
  results: Record<string, unknown>[];
};

type LookupSource = NonNullable<ReportFilterField["source"]>;
type LookupItem = Record<string, unknown>;

function toLabel(key: string): string {
  return key
    .replace(/_/g, " ")
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

const DEFAULT_FILTER_FIELDS: ReportFilterField[] = [
  { key: "keyword", label: "Keyword", type: "text", placeholder: "Search" },
  { key: "start_date", label: "Start Date", type: "date" },
  { key: "end_date", label: "End Date", type: "date" },
];

const LOOKUP_ENDPOINTS: Record<LookupSource, string> = {
  classes: "/api/v1/core/classes/?page_size=500",
  sections: "/api/v1/core/sections/?page_size=800",
  students: "/api/v1/students/students/?is_active=true&page_size=10000",
  subjects: "/api/v1/core/subjects/?page_size=500",
  exams: "/api/v1/exams/types/?page_size=500",
  departments: "/api/v1/hr/departments/?page_size=300",
  designations: "/api/v1/hr/designations/?page_size=300",
  staff: "/api/v1/hr/staff/?page_size=10000",
  routes: "/api/v1/core/transport-routes/?page_size=500",
  vehicles: "/api/v1/core/vehicles/?page_size=500",
  books: "/api/v1/library/books/?page_size=500",
  categories: "/api/v1/core/item-categories/?page_size=500",
  suppliers: "/api/v1/core/suppliers/?page_size=500",
  incidents: "/api/v1/behaviour/incidents/?page_size=500",
};

const FEE_REPORTS = new Set(["accounts/fee-collection"]);

function toStringId(value: unknown): string {
  if (typeof value === "number") return String(value);
  if (typeof value === "string") return value;
  if (value && typeof value === "object" && "id" in value) {
    const maybeId = (value as { id?: unknown }).id;
    if (typeof maybeId === "number") return String(maybeId);
    if (typeof maybeId === "string") return maybeId;
  }
  return "";
}

function normalizeListPayload(payload: unknown): LookupItem[] {
  if (Array.isArray(payload)) {
    return payload as LookupItem[];
  }

  if (payload && typeof payload === "object") {
    const maybeResults = (payload as { results?: unknown }).results;
    if (Array.isArray(maybeResults)) {
      return maybeResults as LookupItem[];
    }
  }

  return [];
}

function displayLabelForSource(source: LookupSource, item: LookupItem): string {
  const name =
    (item.name as string | undefined)
    || (item.title as string | undefined)
    || (item.class_name as string | undefined)
    || (item.section_name as string | undefined)
    || (item.subject_name as string | undefined)
    || (item.book_title as string | undefined)
    || (item.incident_title as string | undefined);

  if (source === "students") {
    const first = (item.first_name as string | undefined) || "";
    const last = (item.last_name as string | undefined) || "";
    const admission = (item.admission_no as string | undefined) || "-";
    const full = `${first} ${last}`.trim();
    return full ? `${full} (${admission})` : `Student ${item.id ?? ""}`;
  }

  if (source === "staff") {
    const first = (item.first_name as string | undefined) || "";
    const last = (item.last_name as string | undefined) || "";
    const staffNo = (item.staff_no as string | undefined) || "-";
    const full = `${first} ${last}`.trim();
    return full ? `${full} (${staffNo})` : `Staff ${item.id ?? ""}`;
  }

  if (source === "vehicles") {
    const vehicleNo = (item.vehicle_no as string | undefined) || (item.number as string | undefined) || "";
    const model = (item.model as string | undefined) || "";
    const text = [vehicleNo, model].filter(Boolean).join(" - ");
    return text || `Vehicle ${item.id ?? ""}`;
  }

  if (source === "incidents") {
    return name || `Incident ${item.id ?? ""}`;
  }

  return name || `${toLabel(String(item.id ?? "item"))} ${item.id ?? ""}`;
}

function getDependencyValue(item: LookupItem, key: string): string {
  if (key === "class_id") {
    return toStringId(item.class_id ?? item.school_class ?? item.current_class ?? item.class);
  }

  if (key === "section_id") {
    return toStringId(item.section_id ?? item.current_section ?? item.section);
  }

  if (key === "department_id") {
    return toStringId(item.department_id ?? item.department);
  }

  if (key === "designation_id") {
    return toStringId(item.designation_id ?? item.designation);
  }

  if (key === "route_id") {
    return toStringId(item.route_id ?? item.transport_route_id ?? item.transport_route);
  }

  return toStringId(item[key]);
}

function createInitialFilters(fields: ReportFilterField[]): Record<string, string> {
  return fields.reduce<Record<string, string>>((acc, field) => {
    if (field.type === "select") {
      acc[field.key] = field.options?.[0]?.value ?? "";
      return acc;
    }

    acc[field.key] = "";
    return acc;
  }, {});
}

type ExportFormat = "csv" | "excel" | "pdf";
const EXPORTS: { format: ExportFormat; label: string }[] = [
  { format: "csv", label: "Export CSV" },
  { format: "excel", label: "Export Excel" },
  { format: "pdf", label: "Export PDF" },
];

export default function ReportExplorer({ definition }: { definition: ReportDefinition }) {
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState<ExportFormat | null>(null);
  const [error, setError] = useState("");
  const [lookupError, setLookupError] = useState("");
  const [report, setReport] = useState<ReportResponse | null>(null);
  const [lookupOptions, setLookupOptions] = useState<Record<LookupSource, LookupItem[]>>({} as Record<LookupSource, LookupItem[]>);
  const latest = useRef(0);

  const filterFields = useMemo<ReportFilterField[]>(() => {
    return definition.filterFields && definition.filterFields.length > 0
      ? definition.filterFields
      : DEFAULT_FILTER_FIELDS;
  }, [definition.filterFields]);
  const [filters, setFilters] = useState<Record<string, string>>(() => createInitialFilters(filterFields));

  useEffect(() => {
    const sources = Array.from(new Set(filterFields.map((field) => field.source).filter(Boolean))) as LookupSource[];
    if (!sources.length) {
      setLookupOptions({} as Record<LookupSource, LookupItem[]>);
      return;
    }

    let isMounted = true;

    const loadLookups = async () => {
      const settled = await Promise.allSettled(
        sources.map(async (source) => {
          const response = await apiRequestWithRefresh<unknown>(
            // Fee staff may see fee reports without the Students permission.
            source === "students" && FEE_REPORTS.has(definition.key) ? "/api/v1/fees/students/?page_size=10000" : LOOKUP_ENDPOINTS[source],
          );
          return [source, normalizeListPayload(response)] as const;
        }),
      );

      if (!isMounted) return;

      const next: Partial<Record<LookupSource, LookupItem[]>> = {};
      let hasLookupFailure = false;

      settled.forEach((entry) => {
        if (entry.status === "fulfilled") {
          const [source, items] = entry.value;
          next[source] = items;
        } else {
          hasLookupFailure = true;
        }
      });

      setLookupOptions(next as Record<LookupSource, LookupItem[]>);

      if (hasLookupFailure) {
        setLookupError("Some of the filter lists could not be loaded. Reload the page to try again.");
      }
    };

    void loadLookups();

    return () => {
      isMounted = false;
    };
  }, [definition.key, filterFields]);

  const query = useCallback((extra: Record<string, string>) => {
    const params = new URLSearchParams(extra);
    for (const field of filterFields) {
      const value = (filters[field.key] ?? "").trim();
      if (value) params.set(field.key, value);
    }
    return `${definition.endpoint}?${params}`;
  }, [definition.endpoint, filterFields, filters]);

  const load = useCallback(async (page: number) => {
    const ticket = ++latest.current;
    setLoading(true);
    setError("");
    try {
      const data = await apiRequestWithRefresh<ReportResponse>(query({ page: String(page), page_size: "20" }));
      if (ticket === latest.current) setReport(data);
    } catch (err) {
      if (ticket !== latest.current) return;
      setError(err instanceof Error ? err.message : "The report could not be loaded.");
      setReport(null);
    } finally {
      if (ticket === latest.current) setLoading(false);
    }
  }, [query]);

  // The table always shows what the filters say; typing waits for a short pause.
  useEffect(() => {
    const timer = setTimeout(() => void load(1), 300);
    return () => clearTimeout(timer);
  }, [load]);

  const downloadExport = async (format: ExportFormat) => {
    setExporting(format);
    setError("");
    try {
      const response = await apiRequestWithRefreshResponse(query({ export: format }));
      const name = /filename="?([^";]+)"?/i.exec(response.headers.get("content-disposition") ?? "")?.[1];
      downloadFile(await response.blob(), name ?? `${definition.key.replace("/", "-")}.${format === "excel" ? "xlsx" : format}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The report could not be exported.");
    } finally {
      setExporting(null);
    }
  };

  const columns = report?.columns ?? [];
  const rows = report?.results ?? [];
  const page = report?.page ?? 1;
  const totalPages = report?.total_pages ?? 1;

  return (
    <div className="legacy-panel">
      <section className="sms-breadcrumb mb-20">
        <div className="container-fluid">
          <div className="d-flex justify-content-between align-items-center">
            <h1 className="m-0 text-2xl">{definition.title}</h1>
            <div className="d-flex gap-8 text-muted-13">
              <span>Dashboard</span>
              <span>/</span>
              <span>Reports</span>
              <span>/</span>
              <span>{definition.title}</span>
            </div>
          </div>
        </div>
      </section>

      <section className="admin-visitor-area up_st_admin_visitor">
        <div className="container-fluid p-0">
          <div className="white-box report-criteria-box">
            <div className="report-criteria-header">
              <h3>Filters</h3>
              <div className="report-export-actions">
                {EXPORTS.map(({ format, label }) => (
                  <button
                    key={format}
                    type="button"
                    onClick={() => void downloadExport(format)}
                    disabled={exporting !== null || !report?.count}
                    className={`report-btn report-btn-${format}`}
                  >
                    {exporting === format ? "Preparing..." : label}
                  </button>
                ))}
              </div>
            </div>
            <div className="row align-items-end">
              {filterFields.map((field) => {
                const controlId = `report-filter-${field.key}`;
                const value = filters[field.key] ?? "";
                const dependencyKeys = field.dependsOn ?? [];

                const dynamicSelectOptions = field.source
                  ? (lookupOptions[field.source] ?? [])
                      .filter((item) =>
                        dependencyKeys.every((dependencyKey) => {
                          const selected = (filters[dependencyKey] ?? "").trim();
                          if (!selected) return true;
                          return getDependencyValue(item, dependencyKey) === selected;
                        }),
                      )
                      .map((item) => ({
                        value: toStringId(item.id),
                        // "A" says little on its own: name the class until one is chosen.
                        label: [
                          field.source === "sections" && !filters.class_id && lookupOptions.classes?.find((one) => one.id === item.school_class)?.name,
                          displayLabelForSource(field.source as LookupSource, item),
                        ].filter(Boolean).join(" "),
                      }))
                  : [];

                const finalOptions = field.options && field.options.length > 0
                  ? field.options
                  : dynamicSelectOptions;

                if (field.type === "select") {
                  return (
                    <div key={field.key} className="col-lg-3 col-md-4 col-sm-6 col-12 report-field">
                      <label htmlFor={controlId}>
                        {field.label}
                      </label>
                      <select
                        id={controlId}
                        value={value}
                        onChange={(event) => {
                          const nextValue = event.target.value;
                          setFilters((prev) => {
                            const next = { ...prev, [field.key]: nextValue };

                            filterFields.forEach((candidate) => {
                              if (candidate.dependsOn?.includes(field.key)) {
                                next[candidate.key] = "";
                              }
                            });

                            return next;
                          });
                        }}
                        className="report-control"
                      >
                        {!field.options && <option value="">All</option>}
                        {finalOptions.map((option) => (
                          <option key={`${field.key}-${option.value || "all"}`} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  );
                }

                return (
                  <div key={field.key} className="col-lg-3 col-md-4 col-sm-6 col-12 report-field">
                    <label htmlFor={controlId}>
                      {field.label}
                    </label>
                    <input
                      id={controlId}
                      type={field.type}
                      value={value}
                      onChange={(event) => setFilters((prev) => ({ ...prev, [field.key]: event.target.value }))}
                      placeholder={field.placeholder || field.label}
                      className="report-control"
                    />
                  </div>
                );
              })}

              <div className="col-lg-3 col-md-4 col-sm-6 col-12 report-field report-field-actions">
                <label htmlFor="report-search-action">Actions</label>
                <div className="report-actions report-actions-inline" id="report-search-action">
                <button
                  type="button"
                  onClick={() => void load(1)}
                  disabled={loading}
                  className="report-btn report-btn-primary"
                >
                  {loading ? "Loading..." : "Search"}
                </button>
                <button
                  type="button"
                  onClick={() => setFilters(createInitialFilters(filterFields))}
                  disabled={loading}
                  className="report-btn report-btn-outline"
                >
                  Reset
                </button>
                </div>
              </div>
            </div>

            {(error || lookupError) && <div role="alert" className="mt-2.5 text-[var(--warning)]">{error || lookupError}</div>}
          </div>

          <div className="white-box report-criteria-box">
            <div className="report-meta" aria-live="polite">
              {loading && !report ? "Loading..." : `Total Records: ${(report?.count ?? 0).toLocaleString("en-IN")}`}
              {report?.total != null && ` · Total: ₹${reportCell(report.total, true)}`}
            </div>

            <div className="report-table-wrap">
              <table className="report-table">
                <thead>
                  <tr>
                    {columns.map((column) => (
                      <th key={column.key} style={column.money ? { textAlign: "right" } : undefined}>
                        {column.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row, idx) => (
                    <tr key={idx}>
                      {columns.map((column) => (
                        <td key={column.key} style={column.money ? { textAlign: "right" } : undefined}>
                          {reportCell(row[column.key], column.money)}
                        </td>
                      ))}
                    </tr>
                  ))}
                  {rows.length === 0 && (
                    <tr>
                      <td colSpan={Math.max(columns.length, 1)}>
                        {loading ? "Loading..." : error ? "The report could not be shown." : "Nothing matches these filters."}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            <div className="report-pagination">
              <button
                type="button"
                disabled={page <= 1 || loading}
                onClick={() => void load(page - 1)}
                className="report-btn report-btn-outline"
              >
                Previous
              </button>
              <span className="text-[13px] text-[var(--text-muted)]">
                Page {page} of {totalPages}
              </span>
              <button
                type="button"
                disabled={page >= totalPages || loading}
                onClick={() => void load(page + 1)}
                className="report-btn report-btn-outline"
              >
                Next
              </button>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
