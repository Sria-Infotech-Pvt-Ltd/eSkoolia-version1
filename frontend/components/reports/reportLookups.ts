"use client";

import { useEffect, useMemo, useState } from "react";
import { apiRequestWithRefresh } from "@/lib/api-auth";
import type { ReportFilterField } from "@/lib/reports-config";

export type Source = NonNullable<ReportFilterField["source"]>;
export type Option = { value: string; label: string };
type Item = Record<string, unknown> & { id: number };

const PATHS: Record<Exclude<Source, "students">, string> = {
  classes: "/api/v1/core/classes/?page_size=500",
  sections: "/api/v1/core/sections/?page_size=800",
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

/** The filter that a list hangs on, and where its rows keep it. */
const PARENT: Record<string, string[]> = {
  class_id: ["class_id", "school_class", "current_class", "class"],
  section_id: ["section_id", "current_section", "section"],
  department_id: ["department_id", "department"],
  designation_id: ["designation_id", "designation"],
  route_id: ["route_id", "transport_route_id", "transport_route"],
};

const idOf = (value: unknown): string =>
  value && typeof value === "object" ? idOf((value as { id?: unknown }).id) : value === null || value === undefined ? "" : String(value);

function nameOf(source: Source, item: Item): string {
  const text = (...keys: string[]) => keys.map((key) => item[key]).filter((part) => typeof part === "string" && part).join(" ");
  if (source === "students") return `${text("first_name", "last_name")} (${text("admission_no") || "-"})`;
  if (source === "staff") return `${text("first_name", "last_name")} (${text("staff_no") || "-"})`;
  if (source === "vehicles") return [text("vehicle_no") || text("number"), text("model")].filter(Boolean).join(" - ") || `Vehicle ${item.id}`;
  return text("name") || text("title") || text("class_name") || text("section_name") || text("subject_name") || `No. ${item.id}`;
}

/**
 * The choices of the filter lists on show. A list is fetched when its filter first appears; the students of a class
 * once that class is chosen, never the whole school.
 */
export function useLookups(fields: ReportFilterField[], values: Record<string, string>, feeReport: boolean) {
  const [lists, setLists] = useState<Record<string, Item[]>>({});
  const [failed, setFailed] = useState(false);

  const wanted = useMemo(() => {
    const paths = new Map<string, string>();
    for (const { source } of fields) {
      if (!source) continue;
      if (source !== "students") paths.set(source, PATHS[source]);
      // Fee staff may see fee reports without the Students permission.
      else if (feeReport) paths.set("students", "/api/v1/fees/students/?page_size=10000");
      else if (values.class_id) paths.set(`students ${values.class_id}`, `/api/v1/students/students/?is_active=true&page_size=1000&class=${values.class_id}`);
    }
    return paths;
  }, [fields, values.class_id, feeReport]);

  useEffect(() => {
    let here = true;
    wanted.forEach((path, key) => {
      if (lists[key]) return;
      apiRequestWithRefresh<{ results?: Item[] } | Item[]>(path, { silent401: true })
        .then((data) => { if (here) setLists((all) => ({ ...all, [key]: Array.isArray(data) ? data : data.results ?? [] })); })
        .catch(() => { if (here) setFailed(true); });
    });
    return () => { here = false; };
    // `lists` only says what is already here: a new list must not start the others again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted]);

  const optionsFor = (field: ReportFilterField): Option[] => {
    if (field.options) return field.options;
    const source = field.source;
    if (!source) return [];
    const items = lists[source === "students" && !feeReport ? `students ${values.class_id}` : source] ?? [];
    return items
      .filter((item) => (field.dependsOn ?? []).every((key) => !values[key] || PARENT[key]?.some((name) => idOf(item[name]) === values[key])))
      .map((item) => ({
        value: String(item.id),
        // "A" says little on its own: name the class until one is chosen.
        label: [
          source === "sections" && !values.class_id && lists.classes?.find((one) => String(one.id) === idOf(item.school_class))?.name,
          nameOf(source, item),
        ].filter(Boolean).join(" "),
      }));
  };

  return { optionsFor, failed };
}
