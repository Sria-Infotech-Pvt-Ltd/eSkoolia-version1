"use client";

import { downloadCsv } from "@/lib/csv";
import { useEffect, useMemo, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Download, Search, Plus } from "lucide-react";
import { toast } from "react-toastify";
import { apiRequestWithRefresh } from "@/lib/api-auth";
import { errorText, moveStage, runBulk, splitDescription } from "@/lib/admissionEnquiry";
import type { ApiInquiry, ApiSchoolClass, ClassConfig, StageTab } from "@/types/admissions";
import { ApplicationRow } from "./ApplicationRow";
import { ApplicationDetailPanel } from "./ApplicationDetailPanel";
import { BulkActionBar } from "./BulkActionBar";
import { TemplatePicker } from "./TemplatePicker";

interface Props {
  selectedClassId: number | null;
  classes: ApiSchoolClass[];
  allInquiries: ApiInquiry[];
  today: string;
  onOpenLog: (inq: ApiInquiry) => void;
  onOpenCall: (inq: ApiInquiry) => void;
  onOpenWA: (inq: ApiInquiry) => void;
  onEdit: (inq: ApiInquiry) => void;
  onNewInquiry: () => void;
  onReload: () => void;
  forcedStage?: StageTab | null;
  classConfig?: ClassConfig;
  onConvert?: (inq: ApiInquiry) => void;
}

const PAGE_SIZE = 25;

const STAGE_TABS: { key: StageTab; label: string }[] = [
  { key: "all",      label: "All" },
  { key: "new",      label: "New" },
  { key: "active",   label: "In Conversation" },
  { key: "pending",  label: "Decision Pending" },
  { key: "enrolled", label: "Converted" },
  { key: "waitlist", label: "Waitlist" },
  { key: "cold",     label: "Cold / Dropped" },
  { key: "overdue",  label: "Overdue" },
  { key: "visits",   label: "Visits Today" },
];

/** A campus visit booked for today, from Log Contact or from the visit date in the form. */
export function isVisitToday(inq: ApiInquiry, today: string): boolean {
  if (inq.active_status !== 1) return false;
  const booked = inq.follow_ups?.at(-1)?.response === "Campus Visit Scheduled" && inq.next_follow_up_date === today;
  return booked || splitDescription(inq.description).details.preferred_visit_date === today;
}

function filterByStage(inqs: ApiInquiry[], stage: StageTab, today: string): ApiInquiry[] {
  if (stage === "all")      return inqs.filter((i) => i.active_status === 1 || i.status === "enrolled");
  if (stage === "new")      return inqs.filter((i) => i.status === "new" && i.active_status === 1);
  if (stage === "active")   return inqs.filter((i) => i.status === "contacted" && i.active_status === 1);
  if (stage === "pending")  return inqs.filter((i) => i.status === "visited" && i.active_status === 1);
  if (stage === "enrolled") return inqs.filter((i) => i.status === "enrolled");
  if (stage === "waitlist") return inqs.filter((i) => i.status === "waitlisted");
  if (stage === "overdue")  return inqs.filter((i) => i.active_status === 1 && i.next_follow_up_date && i.next_follow_up_date < today);
  if (stage === "visits")   return inqs.filter((i) => isVisitToday(i, today));
  if (stage === "cold")     return inqs.filter((i) => i.status === "declined" || (i.active_status === 2 && i.status !== "enrolled"));
  return inqs;
}

function getClassName(classes: ApiSchoolClass[], id: number | null): string {
  if (id === null) return "All Classes";
  return classes.find((c) => c.id === id)?.name ?? "Unknown";
}

export function exportCSV(rows: ApiInquiry[], filename: string) {
  downloadCsv(filename, [
    { header: "Name", value: (i) => i.full_name }, { header: "Phone", value: (i) => i.phone }, { header: "Email", value: (i) => i.email },
    { header: "Class", value: (i) => i.class_name_resolved }, { header: "Stage", value: (i) => i.status }, { header: "Source", value: (i) => i.source_name },
    { header: "Assigned", value: (i) => i.assigned }, { header: "Query Date", value: (i) => i.query_date }, { header: "Follow-up", value: (i) => i.next_follow_up_date },
  ], rows);
}

export function ClassWorkspace({
  selectedClassId,
  classes,
  allInquiries,
  today,
  onOpenLog,
  onOpenCall,
  onOpenWA,
  onEdit,
  onNewInquiry,
  onReload,
  forcedStage,
  classConfig,
  onConvert,
}: Props) {
  const [activeStage, setActiveStage] = useState<StageTab>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [page, setPage] = useState(1);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [detailId, setDetailId] = useState<number | null>(null);
  const [showTemplatePicker, setShowTemplatePicker] = useState(false);
  const [bulkLoading, setBulkLoading] = useState(false);
  const searchRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Sync forced stage from Morning Brief card clicks
  useEffect(() => {
    if (forcedStage != null) {
      setActiveStage(forcedStage);
      setPage(1);
    }
  }, [forcedStage]);

  // Debounce search
  useEffect(() => {
    if (searchRef.current) clearTimeout(searchRef.current);
    searchRef.current = setTimeout(() => setDebouncedSearch(searchQuery), 300);
    return () => { if (searchRef.current) clearTimeout(searchRef.current); };
  }, [searchQuery]);

  // Another list: back to page 1, and nothing stays selected out of sight
  useEffect(() => { setPage(1); setSelectedIds(new Set()); }, [activeStage, debouncedSearch, selectedClassId]);

  const classFiltered = useMemo(
    () =>
      selectedClassId === null
        ? allInquiries
        : allInquiries.filter((i) => i.school_class === selectedClassId),
    [allInquiries, selectedClassId]
  );

  const stageCounts = useMemo(() => {
    const counts = {} as Record<StageTab, number>;
    STAGE_TABS.forEach((t) => { counts[t.key] = filterByStage(classFiltered, t.key, today).length; });
    return counts;
  }, [classFiltered, today]);

  const filtered = useMemo(() => {
    const base = filterByStage(classFiltered, activeStage, today);
    if (!debouncedSearch) return base;
    const q = debouncedSearch.trim().toLowerCase();
    return base.filter(
      (i) =>
        i.full_name.toLowerCase().includes(q) ||
        (i.child_name || "").toLowerCase().includes(q) ||
        i.phone.includes(q) ||
        (i.class_name_resolved || "").toLowerCase().includes(q)
    );
  }, [classFiltered, activeStage, debouncedSearch, today]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const paginated = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const toggleSelect = (id: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  /** Runs one change on every selected enquiry and says exactly how many were saved. */
  const changeSelected = async (doneText: string, run: (ids: number[]) => Promise<{ done: number; failed: number; reason: string }>) => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    setBulkLoading(true);
    try {
      const { done, failed, reason } = await run(ids);
      if (done > 0) toast.success(`${done} ${done === 1 ? "enquiry" : "enquiries"} ${doneText}.`);
      if (failed > 0) toast.error(`${failed} not changed. ${reason}`.trim());
      if (failed === 0) setSelectedIds(new Set());
    } catch (error) {
      toast.error(errorText(error, "Could not change the selected enquiries. Please try again."));
    } finally {
      setBulkLoading(false);
      onReload();
    }
  };

  const handleBulkMoveStage = (stage: string) =>
    changeSelected("moved", (ids) => runBulk("update_status", ids, { status: stage }));

  const handleBulkAssign = (name: string) =>
    changeSelected(`assigned to ${name}`, (ids) => runBulk("assign", ids, { assigned: name }));

  const handleBulkDelete = () => {
    if (!window.confirm(`Delete ${selectedIds.size} selected ${selectedIds.size === 1 ? "enquiry" : "enquiries"}? This cannot be undone.`)) return;
    void changeSelected("deleted", async (ids) => {
      let done = 0, failed = 0, reason = "";
      for (const id of ids) {
        try {
          await apiRequestWithRefresh(`/api/v1/admissions/inquiries/${id}/`, { method: "DELETE" });
          done += 1;
        } catch (error) {
          failed += 1; reason = errorText(error, "");
        }
      }
      return { done, failed, reason };
    });
  };

  const handleInlineStageMove = async (id: number, stage: string) => {
    try {
      await moveStage(id, stage);
      onReload();
    } catch (error) {
      toast.error(errorText(error, "Could not change the stage. Please try again."));
    }
  };

  const className = getClassName(classes, selectedClassId);

  // Funnel bar data
  const enrolledCount = classConfig?.enrolledCount ?? 0;
  const seatsFilled = classConfig?.seatsFilled ?? 0;
  const capacity = classConfig?.capacity ?? 0;
  const pipelineCount = classConfig?.pipelineCount ?? 0;
  const totalCount = classConfig?.totalCount ?? 0;
  const conversionPct = totalCount > 0 ? Math.round((enrolledCount / totalCount) * 100) : 0;
  // Read from the list, so the panel always shows what is saved.
  const detailInquiry = allInquiries.find((i) => i.id === detailId) ?? null;

  // First selected inquiry (for TemplatePicker preview)
  const firstSelectedInquiry = useMemo(() => {
    const firstId = Array.from(selectedIds)[0];
    return firstId != null ? (allInquiries.find((i) => i.id === firstId) ?? null) : null;
  }, [selectedIds, allInquiries]);

  return (
    <motion.div
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0, transition: { duration: 0.35 } }}
      className="relative"
    >
      {/* Section header */}
      <div className="flex flex-wrap items-center gap-3 py-3 px-4">
        <span className="inline-flex items-center justify-center w-6 h-6 rounded-md bg-gray-100 text-xs font-bold text-gray-500">
          03
        </span>
        <span className="text-sm font-semibold text-gray-800">Class Workspace</span>
        <span className="text-xs text-gray-400">·</span>
        <span className="text-xs font-medium text-indigo-600">{className}</span>
        <div className="flex gap-2 ml-auto flex-wrap">
          <button
            onClick={() => exportCSV(filtered, `${className.replace(/\s+/g, "_")}_inquiries.csv`)}
            className="flex items-center gap-1.5 border border-gray-200 text-gray-700 rounded-lg px-3 py-1.5 text-sm hover:bg-gray-50 transition-colors"
            title="Export CSV"
          >
            <Download size={13} /> Export
          </button>
          <button
            onClick={onNewInquiry}
            className="bg-[var(--erp-primary)] text-white rounded-lg px-4 py-2 text-sm font-medium hover:bg-[var(--erp-primary-hover)] flex items-center gap-1.5 hidden"
            style={{ display: 'none' }}
          >
            <Plus size={13} /> New Inquiry
          </button>
        </div>
      </div>

      {/* Conversion funnel bar */}
      {classConfig && capacity > 0 && (
        <div className="px-4 mb-3">
          <div className="flex items-center gap-4 px-4 py-2.5 bg-gray-50 rounded-xl border border-gray-100 text-xs text-gray-600 flex-wrap gap-y-1">
            <span>
              <span className="font-semibold text-gray-900">{seatsFilled}</span>
              <span className="text-gray-400"> / {capacity} seats filled</span>
            </span>
            <span className="w-px h-3 bg-gray-200 flex-shrink-0" />
            <span>
              <span className="font-semibold text-gray-900">{Math.max(0, capacity - seatsFilled)}</span>
              <span className="text-gray-400"> remaining</span>
            </span>
            <span className="w-px h-3 bg-gray-200 flex-shrink-0" />
            <span>
              <span className="font-semibold text-indigo-600">{pipelineCount}</span>
              <span className="text-gray-400"> in pipeline</span>
            </span>
            {totalCount > 0 && (
              <>
                <span className="w-px h-3 bg-gray-200 flex-shrink-0" />
                <span>
                  <span className={`font-semibold ${conversionPct >= 50 ? "text-green-600" : conversionPct >= 25 ? "text-amber-600" : "text-red-500"}`}>
                    {conversionPct}%
                  </span>
                  <span className="text-gray-400"> conversion</span>
                </span>
              </>
            )}
            {/* capacity fill bar */}
            <div className="ml-auto w-24 h-1.5 bg-gray-200 rounded-full overflow-hidden flex-shrink-0">
              <motion.div
                className={`h-full rounded-full ${
                  capacity > 0 && seatsFilled / capacity > 0.9 ? "bg-red-400" :
                  capacity > 0 && seatsFilled / capacity > 0.6 ? "bg-amber-400" : "bg-indigo-400"
                }`}
                initial={{ width: 0 }}
                animate={{ width: capacity > 0 ? `${Math.min(100, (seatsFilled / capacity) * 100)}%` : "0%" }}
                transition={{ duration: 0.8, ease: "easeOut" }}
              />
            </div>
          </div>
        </div>
      )}

      {/* Stage tabs */}
      <div className="px-4 mb-3 flex items-center gap-1 overflow-x-auto pb-1 relative">
        {STAGE_TABS.map((t) => (
          <button
            key={t.key}
            onClick={() => setActiveStage(t.key)}
            className={`relative flex-shrink-0 rounded-full px-3 py-1 text-sm transition-colors ${
              activeStage === t.key
                ? "bg-[var(--erp-primary)] text-white"
                : "bg-gray-100 text-gray-600 hover:bg-gray-200"
            }`}
          >
            {activeStage === t.key && (
              <motion.span
                layoutId="stage-tab-indicator"
                className="absolute inset-0 bg-[var(--erp-primary)] rounded-full -z-10"
              />
            )}
            {t.label}
            {stageCounts[t.key] > 0 && (
              <span className={`ml-1.5 text-xs font-bold ${activeStage === t.key ? "text-indigo-200" : "text-gray-400"}`}>
                {stageCounts[t.key]}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* Search */}
      <div className="px-4 mb-3">
        <div className="relative">
          <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search name or phone…"
            className="pl-9 pr-4 py-2 text-sm border border-gray-200 rounded-xl w-full max-w-xs focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
          />
        </div>
      </div>

      {/* Table */}
      <div className="px-4 pb-4">
        <div className="rounded-xl border border-gray-100 overflow-hidden">
          {filtered.length === 0 ? (
            <div className="text-center py-16 text-gray-400">
              <div className="text-4xl mb-3">🔍</div>
              <p className="text-sm font-medium text-gray-500">
                {debouncedSearch ? "No results match your search." : "No enquiries in this stage."}
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr className="border-b border-gray-100 bg-gray-50/60">
                    <th className="w-8 px-3 py-2.5">
                      <input
                        type="checkbox"
                        checked={paginated.length > 0 && paginated.every((i) => selectedIds.has(i.id))}
                        onChange={(e) => {
                          if (e.target.checked) setSelectedIds(new Set(paginated.map((i) => i.id)));
                          else setSelectedIds(new Set());
                        }}
                        className="rounded border-gray-300 text-indigo-600"
                      />
                    </th>
                    <th className="px-3 py-2.5 text-left text-xs font-semibold text-gray-500 uppercase tracking-wide">Name</th>
                    <th className="px-3 py-2.5 text-left text-xs font-semibold text-gray-500 uppercase tracking-wide">Grade</th>
                    <th className="px-3 py-2.5 text-left text-xs font-semibold text-gray-500 uppercase tracking-wide">Source</th>
                    <th className="px-3 py-2.5 text-left text-xs font-semibold text-gray-500 uppercase tracking-wide">Age</th>
                    <th className="px-3 py-2.5 text-left text-xs font-semibold text-gray-500 uppercase tracking-wide">Stage</th>
                    <th className="px-3 py-2.5 text-left text-xs font-semibold text-gray-500 uppercase tracking-wide">Follow-up</th>
                    <th className="px-3 py-2.5 text-left text-xs font-semibold text-gray-500 uppercase tracking-wide">Counsellor</th>
                    <th className="w-28 px-3 py-2.5 text-right text-xs font-semibold text-gray-500 uppercase tracking-wide">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  <AnimatePresence mode="popLayout">
                    {paginated.map((inq) => (
                      <ApplicationRow
                        key={inq.id}
                        inquiry={inq}
                        isSelected={selectedIds.has(inq.id)}
                        today={today}
                        onToggleSelect={toggleSelect}
                        onOpenDetail={(inq) => setDetailId(inq.id)}
                        onOpenLog={onOpenLog}
                        onOpenCall={onOpenCall}
                        onOpenWA={onOpenWA}
                        onInlineStageMove={handleInlineStageMove}
                        onConvert={onConvert}
                      />
                    ))}
                  </AnimatePresence>
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Pagination */}
        {totalPages > 1 && (
          <div className="mt-3 flex items-center justify-between text-sm text-gray-500">
            <span>
              {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, filtered.length)} of {filtered.length}
            </span>
            <div className="flex gap-2">
              <button
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={page === 1}
                className="border border-gray-200 text-gray-700 rounded-lg px-4 py-2 text-sm hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                ← Prev
              </button>
              <button
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={page === totalPages}
                className="border border-gray-200 text-gray-700 rounded-lg px-4 py-2 text-sm hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                Next →
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Detail panel */}
      <ApplicationDetailPanel
        inquiry={detailInquiry}
        isOpen={!!detailInquiry}
        onClose={() => setDetailId(null)}
        onOpenLog={onOpenLog}
        onOpenCall={onOpenCall}
        onOpenWA={onOpenWA}
        onEdit={(inq) => { setDetailId(null); onEdit(inq); }}
        today={today}
        onReload={onReload}
        onConvert={onConvert}
      />

      {/* Bulk action bar */}
      <BulkActionBar
        selectedCount={selectedIds.size}
        isLoading={bulkLoading}
        onSendMessage={() => setShowTemplatePicker(true)}
        onMoveStage={handleBulkMoveStage}
        onAssign={handleBulkAssign}
        onDelete={handleBulkDelete}
        onClear={() => setSelectedIds(new Set())}
      />

      {/* Template picker for bulk message */}
      <TemplatePicker
        isOpen={showTemplatePicker}
        onClose={() => setShowTemplatePicker(false)}
        onSelect={(templateBody) => {
          setShowTemplatePicker(false);
          void changeSelected("sent a message", (ids) => runBulk("send_whatsapp", ids, { text: templateBody }));
        }}
        inquiry={firstSelectedInquiry}
      />

    </motion.div>
  );
}
