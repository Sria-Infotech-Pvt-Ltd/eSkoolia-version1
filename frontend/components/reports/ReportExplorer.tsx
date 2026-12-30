"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, Columns3 } from "lucide-react";
import { ErpMenu } from "@/components/common/ErpMenu";
import { ErpPage } from "@/components/common/ErpPage";
import { LiveNumber } from "@/components/common/LiveNumber";
import { PaginationControls } from "@/components/common/PaginationControls";
import { usePermissions } from "@/hooks/usePermissions";
import { apiRequestWithRefresh } from "@/lib/api-auth";
import { rupees, type ReportColumn } from "@/lib/report-cell";
import type { ReportDefinition } from "@/lib/reports-config";
import { ExportMenu } from "./ExportMenu";
import { saveReport, type ReportFile } from "./reportFiles";
import { ReportFilters, untouched, type Filters } from "./ReportFilters";
import { ReportTable } from "./ReportTable";

type Card = { label: string; value: string | number; hint: string; kind: "number" | "money" | "text"; filter: Record<string, string> | null; attention: boolean };
type ReportResponse = {
  count: number;
  page: number;
  page_size: number;
  total_pages: number;
  columns: ReportColumn[];
  groups: { key: string; label: string }[];
  /** The money column added up over every row found, not only this page. */
  total: string | null;
  total_key: string | null;
  results: Record<string, unknown>[];
  /** Sent with the first page only. */
  cards?: Card[];
};
/** Everything that says which list is on screen. All of it is in the address, so a report can be bookmarked, shared and come back to. */
type View = { filters: Filters; group: string; sort: string; page: number; size: number };

const SIZE = 25;

function fromAddress(definition: ReportDefinition, address: URLSearchParams | null): View {
  const number = (key: string, other: number) => Math.max(1, Math.floor(Number(address?.get(key))) || other);
  return {
    filters: Object.fromEntries(definition.filterFields.map((field) => [field.key, address?.get(field.key) ?? untouched(field)])),
    group: address?.get("group") ?? "", sort: address?.get("sort") ?? "", page: number("page", 1), size: Math.min(100, number("size", SIZE)),
  };
}

function toAddress(definition: ReportDefinition, view: View): string {
  const params = new URLSearchParams();
  for (const field of definition.filterFields) {
    const value = view.filters[field.key]?.trim() ?? "";
    if (value !== untouched(field)) params.set(field.key, value);
  }
  if (view.group) params.set("group", view.group);
  if (view.sort) params.set("sort", view.sort);
  if (view.page > 1) params.set("page", String(view.page));
  if (view.size !== SIZE) params.set("size", String(view.size));
  return params.toString();
}

export default function ReportExplorer({ definition }: { definition: ReportDefinition }) {
  const { can } = usePermissions();
  const address = useSearchParams();
  const [view, setView] = useState<View>(() => fromAddress(definition, address));
  const [report, setReport] = useState<ReportResponse | null>(null);
  const [cards, setCards] = useState<Card[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [hidden, setHidden] = useState<Record<string, string[]>>({});
  const latest = useRef(0);
  const cardsSeen = useRef(false);

  const query = useCallback((extra: Record<string, string>) => {
    const params = new URLSearchParams(extra);
    for (const [key, value] of Object.entries(view.filters)) if (value.trim()) params.set(key, value.trim());
    if (view.group) params.set("group", view.group);
    if (view.sort) params.set("sort", view.sort);
    return `${definition.endpoint}?${params}`;
  }, [definition.endpoint, view.filters, view.group, view.sort]);

  const load = useCallback(async () => {
    const ticket = ++latest.current;
    setLoading(true);
    setError("");
    try {
      const data = await apiRequestWithRefresh<ReportResponse>(query({ page: String(view.page), page_size: String(view.size) }));
      if (ticket !== latest.current) return;
      setReport(data);
      if (data.cards) setCards(data.cards);
      else if (!cardsSeen.current) {
        // Opened from a link to a later page: the figures come with the first one.
        const first = await apiRequestWithRefresh<ReportResponse>(query({ page: "1", page_size: "1" }));
        if (ticket === latest.current) setCards(first.cards ?? []);
      }
      cardsSeen.current = true;
    } catch (err) {
      if (ticket !== latest.current) return;
      setError(err instanceof Error ? err.message : "The report could not be loaded.");
      setReport(null);
    } finally {
      if (ticket === latest.current) setLoading(false);
    }
  }, [query, view.page, view.size]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const text = toAddress(definition, view);
    if (text !== window.location.search.slice(1)) window.history.replaceState(null, "", text ? `?${text}` : window.location.pathname);
  }, [definition, view]);

  const show = useCallback((change: Partial<View>) => setView((was) => ({ ...was, page: 1, ...change })), []);
  const setFilters = useCallback((filters: Filters) => show({ filters }), [show]);

  const away = hidden[view.group] ?? [];
  const all = report?.columns ?? [];
  const columns = all.filter((column) => !away.includes(column.key));
  const defaults = useMemo(() => Object.fromEntries(definition.filterFields.map((field) => [field.key, untouched(field)])), [definition]);

  const save = async (file: ReportFile) => {
    setSaving(true);
    setError("");
    try {
      await saveReport(query(away.length ? { columns: columns.map((one) => one.key).join(",") } : {}), file, definition.key.replace("/", "-"));
    } catch (err) {
      setError(err instanceof Error ? err.message : "The report could not be exported.");
    } finally {
      setSaving(false);
    }
  };

  const work = definition.work && (!definition.work.permission || can(definition.work.permission)) ? definition.work : null;
  const count = report?.count ?? 0;
  const narrowed = toAddress(definition, { ...view, group: "", sort: "", page: 1, size: SIZE }) !== "";
  const words = definition.title.split(" ");

  return (
    <ErpPage
      title={words.slice(0, -1).join(" ") || words[0]} accent={words.length > 1 ? words.at(-1) : undefined} sub={definition.about}
      actions={
        <>
          {work && <Link href={work.path} className="erp-btn">{work.label} <ArrowRight size={13} aria-hidden /></Link>}
          <ExportMenu primary busy={saving} disabled={!count} onPick={(file) => void save(file)} />
        </>
      }
    >
      <div className="erp-stats rep-cards">
        {(cards.length ? cards : Array.from({ length: 4 }, () => null)).map((card, index) => {
          if (!card) return <article key={index} className="erp-stat rep-card rep-card--wait" aria-hidden />;
          const on = !!card.filter && Object.entries(card.filter).every(([key, value]) => view.filters[key] === value);
          const inside = (
            <>
              <span className="erp-stat__label">{card.label}</span>
              <span className={`erp-stat__value${card.kind === "text" ? " rep-card__words" : ""}`}>
                <LiveNumber value={card.kind === "money" ? rupees(Math.round(Number(card.value))) : typeof card.value === "number" ? card.value.toLocaleString("en-IN") : card.value} />
              </span>
              <span className="erp-stat__hint">{card.hint || "\u00A0"}</span>
            </>
          );
          const look = `erp-stat rep-card${card.attention ? " erp-stat--attention" : ""}`;
          return card.filter ? (
            <button
              key={card.label} type="button" className={look} aria-pressed={on} title={on ? "Show everything again" : `Show only: ${card.label.toLowerCase()}`}
              onClick={() => setFilters({ ...view.filters, ...(on ? Object.fromEntries(Object.keys(card.filter!).map((key) => [key, defaults[key] ?? ""])) : card.filter) })}
            >{inside}</button>
          ) : <article key={card.label} className={look}>{inside}</article>;
        })}
      </div>

      <ReportFilters definition={definition} values={view.filters} onChange={setFilters} />

      {error && <p role="alert" className="erp-notice">{error}</p>}

      <section className="erp-panel rep-list">
        <header className="rep-list__head">
          {report && report.groups.length > 0 ? (
            <div className="erp-tabs rep-groups" role="group" aria-label="How to read this report">
              {[{ key: "", label: "Every record" }, ...report.groups].map((group) => (
                <button key={group.key} type="button" className="erp-tab" aria-pressed={view.group === group.key} onClick={() => show({ group: group.key, sort: "" })}>{group.label}</button>
              ))}
            </div>
          ) : <span />}
          <p className="rep-list__count" aria-live="polite">
            {report ? <><strong>{count.toLocaleString("en-IN")}</strong> {view.group ? (count === 1 ? "line" : "lines") : count === 1 ? "record" : "records"}</> : loading ? "Loading…" : ""}
          </p>
          <ErpMenu className="erp-btn" closeOnPick={false} icon={<Columns3 size={13} aria-hidden />} label="Columns" title="Choose the columns, also for the export">
            <fieldset className="rep-columns">
              <legend>Columns on screen and in the export</legend>
              {all.map((column) => {
                const on = !away.includes(column.key);
                return (
                  <label key={column.key}>
                    <input
                      type="checkbox" checked={on} disabled={on && columns.length === 1}
                      onChange={() => setHidden((was) => ({ ...was, [view.group]: on ? [...away, column.key] : away.filter((key) => key !== column.key) }))}
                    />
                    {column.label}
                  </label>
                );
              })}
            </fieldset>
          </ErpMenu>
        </header>

        {report && count > 0 ? (
          <>
            <ReportTable
              columns={columns} rows={report.results} sort={view.sort} onSort={(sort) => show({ sort })} busy={loading}
              total={report.total} totalKey={report.total_key} label={`${definition.title} list`}
            />
            <footer className="rep-list__foot">
              <PaginationControls
                currentPage={report.page} totalPages={report.total_pages} totalItems={count} pageSize={report.page_size} loading={loading}
                onPageChange={(page) => show({ page })} onPageSizeChange={(size) => show({ size })}
              />
            </footer>
          </>
        ) : (
          <div className="rep-empty" role="status">
            {loading && !report ? <span className="rep-wait" aria-label="Loading"><i /><i /><i /><i /><i /></span> : error ? (
              <><strong>The report could not be shown</strong><button type="button" className="erp-btn" onClick={() => void load()}>Try again</button></>
            ) : narrowed ? (
              <><strong>Nothing matches these filters</strong><span>Try other dates or another class.</span><button type="button" className="erp-btn" onClick={() => setFilters(defaults)}>Clear the filters</button></>
            ) : (
              <><strong>Nothing here yet</strong><span>{work ? "New records appear here by themselves." : "Records appear here as soon as they are saved."}</span></>
            )}
          </div>
        )}
      </section>
    </ErpPage>
  );
}
