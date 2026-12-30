"use client";

import { useEffect, useMemo, useState } from "react";
import { Search, SlidersHorizontal, X } from "lucide-react";
import { PERIODS, periodOf } from "@/lib/report-dates";
import type { ReportDefinition, ReportFilterField } from "@/lib/reports-config";
import { useLookups } from "./reportLookups";

export type Filters = Record<string, string>;

const DATES = ["start_date", "end_date"];
/** What a filter is before anyone touches it: "Received" for payments, "Studying here" for students. */
export const untouched = (field: ReportFilterField) => field.options?.[0]?.value ?? "";

/** One row of filters. The list below follows every change by itself, so there is no Search button to press. */
export function ReportFilters({ definition, values, onChange }: { definition: ReportDefinition; values: Filters; onChange: (next: Filters) => void }) {
  const fields = definition.filterFields;
  const [main, rest] = useMemo(() => {
    const choices = fields.filter((field) => field.type === "select");
    return [
      definition.main.map((key) => choices.find((field) => field.key === key)).filter((field): field is ReportFilterField => !!field),
      choices.filter((field) => !definition.main.includes(field.key)),
    ];
  }, [definition, fields]);
  const changed = (field: ReportFilterField) => (values[field.key] ?? "") !== untouched(field);
  const hiddenOn = rest.filter(changed).length;
  const [more, setMore] = useState(hiddenOn > 0);
  const shown = useMemo(() => (more ? [...main, ...rest] : main), [main, more, rest]);
  const { optionsFor, failed } = useLookups(shown, values, definition.key.startsWith("accounts/fee"));

  const search = fields.find((field) => field.key === "keyword");
  const dated = fields.some((field) => field.key === "start_date");
  const period = periodOf(values.start_date ?? "", values.end_date ?? "");
  const [custom, setCustom] = useState(false);

  // Typing waits for a short pause before the list is asked for again.
  const [typed, setTyped] = useState(values.keyword ?? "");
  useEffect(() => { setTyped(values.keyword ?? ""); }, [values.keyword]);
  useEffect(() => {
    if (typed === (values.keyword ?? "")) return;
    const timer = setTimeout(() => onChange({ ...values, keyword: typed }), 350);
    return () => clearTimeout(timer);
  }, [typed, values, onChange]);

  const pick = (key: string, value: string) => {
    const next = { ...values, [key]: value };
    for (const field of fields) if (field.dependsOn?.includes(key)) next[field.key] = "";
    onChange(next);
  };

  const clear = () => {
    setCustom(false);
    onChange(Object.fromEntries(fields.map((field) => [field.key, untouched(field)])));
  };

  const select = (field: ReportFilterField) => {
    const id = `report-${field.key}`;
    const waits = field.source === "students" && !values.class_id;
    const options = waits ? [] : optionsFor(field);
    return (
      <label key={field.key} className="erp-field" htmlFor={id}>
        <span>{field.label}</span>
        <select id={id} value={values[field.key] ?? ""} disabled={waits} onChange={(event) => pick(field.key, event.target.value)} data-on={changed(field) || undefined}>
          {!field.options && <option value="">{waits ? "Choose a class first" : "All"}</option>}
          {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
      </label>
    );
  };

  const anything = fields.some(changed);
  return (
    <section className="erp-panel erp-panel--pad rep-filters" aria-label="Filters">
      <div className="rep-filters__row">
        {search && (
          <label className="erp-field erp-field--search" htmlFor="report-keyword">
            <span>Search</span>
            <span className="erp-field__box">
              <Search size={14} aria-hidden />
              <input id="report-keyword" type="search" value={typed} placeholder={definition.search ?? search.placeholder} onChange={(event) => setTyped(event.target.value)} />
            </span>
          </label>
        )}
        {dated && (
          <label className="erp-field" htmlFor="report-period">
            <span>Dates</span>
            <select
              id="report-period" value={custom ? "custom" : period} data-on={period !== "" || undefined}
              onChange={(event) => {
                const chosen = PERIODS.find((one) => one.key === event.target.value);
                setCustom(!chosen);
                if (!chosen) return;
                const { start, end } = chosen.range(new Date());
                onChange({ ...values, start_date: start, end_date: end });
              }}
            >
              {PERIODS.map((one) => <option key={one.key} value={one.key}>{one.label}</option>)}
              <option value="custom">Choose dates…</option>
            </select>
          </label>
        )}
        {dated && (custom || period === "custom") && DATES.map((key, index) => (
          <label key={key} className="erp-field" htmlFor={`report-${key}`}>
            <span>{index ? "To" : "From"}</span>
            <input
              id={`report-${key}`} type="date" value={values[key] ?? ""}
              min={index ? values.start_date || undefined : undefined} max={index ? undefined : values.end_date || undefined}
              onChange={(event) => { setCustom(true); pick(key, event.target.value); }}
            />
          </label>
        ))}
        {main.map(select)}
        <div className="rep-filters__end">
          {rest.length > 0 && (
            <button type="button" className="erp-btn" aria-expanded={more} onClick={() => setMore((was) => !was)}>
              <SlidersHorizontal size={13} aria-hidden /> {more ? "Fewer filters" : "More filters"}
              {!more && hiddenOn > 0 && <span className="erp-tab__count">{hiddenOn}</span>}
            </button>
          )}
          {anything && <button type="button" className="erp-btn erp-btn--ghost" onClick={clear}><X size={13} aria-hidden /> Clear</button>}
        </div>
      </div>
      {more && rest.length > 0 && <div className="rep-filters__row rep-filters__more">{rest.map(select)}</div>}
      {failed && <p role="alert" className="rep-filters__note">Some of the filter lists could not be loaded. Reload the page to try again.</p>}
    </section>
  );
}
