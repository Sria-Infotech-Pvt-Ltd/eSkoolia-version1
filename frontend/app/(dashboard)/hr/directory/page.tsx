"use client";

import { useEffect, useMemo, useState } from "react";
import {
  ChevronDown,
  Eye,
  Pencil,
  FileText,
  Search as SearchIcon,
  Plus,
  X,
} from "lucide-react";
import { useAllDepartments, useStaff } from "@/hooks/useHrApi";
import { BulkImport } from "@/components/common/BulkImport";
import { ExportButton } from "@/components/common/ExportButton";
import { downloadCsv, type CsvColumn } from "@/lib/csv";
import { PapersToCheck } from "@/components/hr/StaffDocuments";
import { StaffProfile } from "@/components/hr/StaffProfile";
import { employmentType, grossMonthly } from "@/lib/staff-pay";
import { usePermissions } from "@/hooks/usePermissions";
import { apiRequestWithRefreshResponse } from "@/lib/api-auth";
import type { Department, Staff } from "@/types/hr";

// Fields as the staff API returns them; the shared `Staff` type uses older names.
type StaffApiRow = Staff & {
  join_date?: string | null;
};

// ─── helpers ─────────────────────────────────────────────────────────────────
function initials(s: Staff): string {
  const full = (s.full_name ?? `${s.first_name ?? ""} ${s.last_name ?? ""}`).trim();
  const parts = full.split(/\s+/).filter(Boolean);
  return (parts[0]?.[0] ?? "?").toUpperCase() + (parts[1]?.[0] ?? "").toUpperCase();
}

function fullName(s: Staff): string {
  return (s.full_name ?? `${s.first_name ?? ""} ${s.last_name ?? ""}`).trim() || s.staff_no;
}

function formatJoining(iso?: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

function formatSalary(n?: number): string {
  if (!n && n !== 0) return "—";
  return `₹${Math.round(n).toLocaleString("en-IN")}`;
}

function joiningDateOf(staff: Staff): string | undefined {
  const s = staff as StaffApiRow;
  return s.join_date || s.joining_date || undefined;
}

/** What onboarding asks for and a spreadsheet cannot carry. */
function filesPending(s: Staff): string[] {
  return [...(s.staff_photo ? [] : ["Photo"]), ...(s.other_document?.length ? [] : ["Signature"])];
}

const STATUS_STYLES: Record<string, string> = {
  active:       "text-emerald-600 bg-emerald-50",
  probation:    "text-amber-600 bg-amber-50",
  inactive:     "text-slate-500 bg-slate-100",
  terminated:   "text-rose-600 bg-rose-50",
  offboarded:   "text-rose-600 bg-rose-50",
};

// ─── department accordion ────────────────────────────────────────────────────
function DepartmentAccordion({
  dept,
  staff,
  open,
  onToggle,
  selected,
  toggleSelect,
  selectMany,
  onView,
}: {
  dept: { id: number | string; name: string };
  staff: Staff[];
  open: boolean;
  onToggle: () => void;
  selected: Set<number>;
  toggleSelect: (id: number) => void;
  selectMany: (ids: number[]) => void;
  onView: (s: Staff) => void;
}) {
  const total = staff.length;
  const active = staff.filter((s) => s.status === "active").length;
  const roles = new Set(staff.map((s) => s.designation_name).filter(Boolean)).size;
  const present = staff.filter((s) => s.is_present).length;
  const marked = staff.filter((s) => s.is_present != null).length; // today's attendance taken
  const presentPct = marked ? Math.round((present / marked) * 100) : 0;
  const donutBg = `conic-gradient(var(--brand) ${presentPct * 3.6}deg, #E8E8EE 0deg)`;

  return (
    <div className="bg-white border border-[#E8E8EE] rounded-[14px] overflow-hidden mb-3 shadow-[0_12px_28px_-24px_rgba(15,23,42,.38)]">
      {/* header */}
      <div
        onClick={onToggle}
        className="flex items-center gap-3 px-4 py-3 cursor-pointer border-l-4 border-[var(--strong,#4F35CC)]"
        style={{ background: "linear-gradient(135deg,#fff 60%,#EEEAFF 100%)" }}
      >
        <button
          type="button"
          className="w-6 h-6 grid place-items-center rounded-md text-slate-500 hover:bg-[#EEEAFF] hover:text-[var(--brand,#6D4AFF)]"
          aria-label={open ? "Collapse" : "Expand"}
        >
          <ChevronDown size={16} className={`transition-transform ${open ? "rotate-180" : ""}`} />
        </button>
        <div className="flex-1 min-w-0">
          <div className="text-[15px] font-[850] text-[#15172A]">{dept.name}</div>
          <div className="mt-1 flex flex-wrap gap-1.5">
            <Chip>{total} staff</Chip>
            <Chip tone="green">{active} active</Chip>
            <Chip tone="violet">{roles} roles</Chip>
            <Chip tone="blue">{marked ? `${present} present today` : "Attendance not taken today"}</Chip>
          </div>
        </div>
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); window.location.href = `/hr/onboard?department=${dept.id}`; }}
          className="hidden sm:inline-flex items-center gap-1.5 h-8 px-3 rounded-[10px] border border-[#E8E8EE] bg-white text-[12px] font-[700] text-[#15172A] hover:border-[var(--brand,#6D4AFF)] hover:text-[var(--brand,#6D4AFF)]"
        >
          <Plus size={13} /> Add staff
        </button>
        <div
          className="w-9 h-9 rounded-full grid place-items-center text-[10px] font-[800] text-white"
          style={{ background: donutBg }}
          title={marked ? `${presentPct}% of the ${marked} marked are present today` : "Attendance not taken today"}
        >
          <div className="w-6 h-6 rounded-full bg-white grid place-items-center text-[10px] font-[800] text-[var(--brand,#6D4AFF)]">
            {marked ? `${presentPct}%` : "–"}
          </div>
        </div>
      </div>

      {/* body */}
      {open && (
        <div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1100px] text-[13px]">
              <thead>
                <tr className="bg-[#FBFCFE] text-[11px] font-[800] tracking-[0.06em] text-[#53627A] uppercase">
                  <th className="w-[42px] py-3 pl-4">
                    <input
                      type="checkbox"
                      aria-label={`Select everyone in ${dept.name}`}
                      checked={total > 0 && staff.every((s) => selected.has(s.id))}
                      onChange={() => selectMany(staff.map((s) => s.id))}
                      className="accent-[var(--brand,#6D4AFF)]"
                    />
                  </th>
                  <th className="text-left py-3">Staff</th>
                  <th className="text-left py-3">Staff ID</th>
                  <th className="text-left py-3">Designation</th>
                  <th className="text-left py-3">Classes / Route</th>
                  <th className="text-left py-3">Joining</th>
                  <th className="text-left py-3">Status</th>
                  <th className="text-left py-3">Salary</th>
                  <th className="text-left py-3 pr-4">Actions</th>
                </tr>
              </thead>
              <tbody>
                {staff.map((s) => {
                  const sel = selected.has(s.id);
                  const statusKey = (s.status ?? "").toLowerCase();
                  return (
                    <tr
                      key={s.id}
                      className={`border-t border-[#EEF0F4] hover:bg-[#FAFAFD] ${sel ? "bg-[#F4F1FF]" : ""}`}
                    >
                      <td className="pl-4 py-3 align-middle">
                        <input
                          type="checkbox"
                          checked={sel}
                          onChange={() => toggleSelect(s.id)}
                          className="accent-[var(--brand,#6D4AFF)]"
                        />
                      </td>
                      <td className="py-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="relative shrink-0">
                            <div className="w-9 h-9 rounded-full bg-[var(--brand,#6D4AFF)] text-white grid place-items-center text-[12px] font-[800]">
                              {initials(s)}
                            </div>
                            {s.is_present && (
                              <span className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-emerald-500 ring-2 ring-white" />
                            )}
                          </div>
                          <div className="min-w-0">
                            <div className="font-[700] text-[#15172A] truncate">{fullName(s)}</div>
                            {s.imported_at && filesPending(s).length > 0 && (
                              <span className="inline-flex px-2 py-0.5 rounded-full text-[10.5px] font-[700] text-amber-600 bg-amber-50" title={`Still to upload: ${filesPending(s).join(", ")}. Use Edit.`}>
                                Imported · files needed
                              </span>
                            )}
                            <div className="text-[11.5px] text-[#64748B] truncate">
                              {s.designation_name || "—"}
                              {s.phone ? ` · ${s.phone}` : ""}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="py-3">
                        <span className="inline-flex items-center px-2 py-1 rounded-md bg-[#F4F4F8] text-[#15172A] text-[11.5px] font-[700] tracking-wide">
                          {s.staff_id || s.staff_no || "—"}
                        </span>
                      </td>
                      <td className="py-3 text-[#15172A]">{s.designation_name || "—"}</td>
                      <td className="py-3 text-[#15172A]">{s.classes_subjects || "—"}</td>
                      <td className="py-3 text-[#15172A]">{formatJoining(joiningDateOf(s))}</td>
                      <td className="py-3">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-[700] capitalize ${STATUS_STYLES[statusKey] ?? "text-slate-600 bg-slate-100"}`}
                        >
                          {s.status || "—"}
                        </span>
                      </td>
                      <td className="py-3 font-[700] text-[#15172A]">
                        {formatSalary(grossMonthly(s))}
                      </td>
                      <td className="pr-4 py-3">
                        <div className="flex items-center gap-1.5 text-[#64748B]">
                          <IconBtn title="View" onClick={() => onView(s)}>
                            <Eye size={15} />
                          </IconBtn>
                          <IconBtn title="Edit" onClick={() => { window.location.href = `/hr/onboard?staff_id=${s.id}`; }}><Pencil size={14} /></IconBtn>
                          <IconBtn title="Documents" onClick={() => { window.location.href = `/hr/onboard?staff_id=${s.id}&step=9`; }}><FileText size={14} /></IconBtn>
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {staff.length === 0 && (
                  <tr>
                    <td colSpan={9} className="py-8 text-center text-[#64748B] text-[13px]">
                      No staff in this department yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

function Chip({
  children,
  tone = "slate",
}: {
  children: React.ReactNode;
  tone?: "slate" | "green" | "violet" | "blue";
}) {
  const map: Record<string, string> = {
    slate:  "bg-[#F4F4F8] text-[#5B5E72]",
    green:  "bg-emerald-50 text-emerald-600",
    violet: "bg-[#EEEAFF] text-[var(--brand,#6D4AFF)]",
    blue:   "bg-blue-50 text-blue-600",
  };
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-[700] ${map[tone]}`}>
      {children}
    </span>
  );
}

function IconBtn({
  title,
  children,
  onClick,
}: {
  title: string;
  children: React.ReactNode;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      className="w-7 h-7 grid place-items-center rounded-md hover:bg-[#EEEAFF] hover:text-[var(--brand,#6D4AFF)] transition-colors"
    >
      {children}
    </button>
  );
}

// ─── profile drawer ──────────────────────────────────────────────────────
function ProfileDrawer({ staff, onClose }: { staff: Staff | null; onClose: () => void }) {
  if (!staff) return null;
  return (
    <div className="fixed inset-0 z-[900] flex justify-end bg-black/35" onClick={onClose}>
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Staff profile"
        className="w-[520px] max-w-[96vw] h-full bg-[#FAFAFB] overflow-auto shadow-[-20px_0_45px_-26px_rgba(15,23,42,.55)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 py-3">
          <strong className="text-[14px] text-[#15172A]">Staff profile</strong>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 grid place-items-center rounded-full text-slate-500 hover:bg-slate-100"
            aria-label="Close"
          >
            <X size={16} />
          </button>
        </div>
        <div className="px-4 pb-6"><StaffProfile staffId={staff.id} /></div>
      </aside>
    </div>
  );
}

// ─── page ────────────────────────────────────────────────────────────────────
const SELECT = "h-9 px-2 border border-[#E8E8EE] rounded-[9px] bg-white text-[13px] w-full";
const NO_FILTERS = { department: "", status: "", employment: "", present: "", files: "" };

export default function HrDirectoryPage() {
  const { data: deptData, loading: deptLoading } = useAllDepartments();
  const [search, setSearch] = useState("");
  const [submittedSearch, setSubmittedSearch] = useState("");
  const { data: staffData, loading: staffLoading, refetch: refetchStaff } = useStaff({ search: submittedSearch || undefined, pageSize: 1000 });

  const [filterOpen, setFilterOpen] = useState(false);
  const [filters, setFilters] = useState(NO_FILTERS);
  const [openDeptId, setOpenDeptId] = useState<number | string | null>(null);
  const [expandAllMode, setExpandAllMode] = useState(false);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [profile, setProfile] = useState<Staff | null>(null);
  const [importing, setImporting] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [confirmDeactivate, setConfirmDeactivate] = useState(false);
  const [bulkMessage, setBulkMessage] = useState("");
  const { can } = usePermissions();

  const departments: Department[] = deptData?.results ?? [];
  const allStaff = useMemo<Staff[]>(() => staffData?.results ?? [], [staffData]);
  const staffList = useMemo(() => allStaff.filter((s) =>
    (!filters.department || String(s.department ?? "") === filters.department)
    && (!filters.status || s.status === filters.status)
    && (!filters.employment || employmentType(s) === filters.employment)
    && (!filters.files || (filters.files === "all" ? !!s.imported_at : !!s.imported_at && filesPending(s).length > 0))
    && (!filters.present || (filters.present === "unmarked" ? s.is_present == null : s.is_present === (filters.present === "yes")))
  ), [allStaff, filters]);
  const activeFilters = Object.values(filters).filter(Boolean).length;
  const narrowed = !!submittedSearch || activeFilters > 0;
  const optionsOf = (read: (s: Staff) => string | undefined) => Array.from(new Set(allStaff.map(read).filter((v): v is string => !!v))).sort();
  // Only what is on the screen may be selected, or a bulk action would reach people nobody can see.
  const changeFilter = (key: keyof typeof NO_FILTERS, value: string) => { setFilters((f) => ({ ...f, [key]: value })); setSelected(new Set()); };

  const grouped = useMemo(() => {
    const byDept = new Map<number | string, Staff[]>();
    for (const s of staffList) {
      const key = s.department ?? "__none";
      const bucket = byDept.get(key) ?? [];
      bucket.push(s);
      byDept.set(key, bucket);
    }
    const result: { dept: { id: number | string; name: string }; staff: Staff[] }[] = [];
    for (const d of departments) {
      const items = byDept.get(d.id) ?? [];
      if (items.length || !narrowed) {
        result.push({ dept: { id: d.id, name: d.name }, staff: items });
      }
    }
    const orphans = byDept.get("__none") ?? [];
    if (orphans.length) result.push({ dept: { id: "__none", name: "Unassigned" }, staff: orphans });
    return result;
  }, [departments, staffList, narrowed]);

  const toggleDept = (id: number | string) => {
    setExpandAllMode(false); // Exit expand-all mode when manually toggling
    setOpenDeptId((current) => (current === id ? null : id));
  };

  const collapseAll = () => {
    setExpandAllMode(false);
    setOpenDeptId(null);
  };

  const expandAll = () => {
    setExpandAllMode(true);
    setOpenDeptId(null); // Clear single-expand selection
  };

  const toggleSelect = (id: number) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const selectMany = (ids: number[]) => {
    setSelected((prev) => {
      const next = new Set(prev);
      const all = ids.every((id) => next.has(id));
      for (const id of ids) { if (all) next.delete(id); else next.add(id); }
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (selected.size === staffList.length) setSelected(new Set());
    else setSelected(new Set(staffList.map((s) => s.id)));
  };

  const runSearch = () => { setSubmittedSearch(search.trim()); setSelected(new Set()); };

  // The first click asks, the second one does it.
  const deactivateSelected = async () => {
    if (!confirmDeactivate) {
      setConfirmDeactivate(true);
      return;
    }
    setBulkBusy(true);
    const failed: number[] = [];
    for (const id of Array.from(selected)) {
      try {
        const response = await apiRequestWithRefreshResponse(`/api/v1/hr/staff/${id}/set_status/`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status: "inactive" }),
        });
        if (!response.ok) failed.push(id);
      } catch {
        failed.push(id);
      }
    }
    setBulkBusy(false);
    setConfirmDeactivate(false);
    setSelected(new Set(failed));
    setBulkMessage(failed.length ? `${failed.length} could not be deactivated.` : "");
    refetchStaff();
  };

  const staffColumns: CsvColumn<Staff>[] = [
    { header: "Staff No", value: (s) => s.staff_no }, { header: "Name", value: fullName }, { header: "Role", value: (s) => s.role_name },
    { header: "Department", value: (s) => s.department_name }, { header: "Designation", value: (s) => s.designation_name },
    { header: "Email", value: (s) => s.email }, { header: "Mobile", value: (s) => s.phone }, { header: "Joining Date", value: joiningDateOf },
    { header: "Employment", value: employmentType }, { header: "Status", value: (s) => s.status },
    { header: "Imported On", value: (s) => s.imported_at?.slice(0, 10) }, { header: "Files Pending", value: (s) => filesPending(s).join(", ") },
  ];
  const exportSelected = () => downloadCsv("selected_staff.csv", staffColumns, staffList.filter((s) => selected.has(s.id)));
  const waitingForFiles = allStaff.filter((s) => s.imported_at && filesPending(s).length).length;

  const totalStaff = staffList.length;
  const totalActive = staffList.filter((s) => s.status === "active").length;
  const totalPresent = staffList.filter((s) => s.is_present).length;

  return (
    <div className="max-w-[1400px] mx-auto">
      {/* Hero */}
      <PapersToCheck mayDecide={can("human_resource.staff.edit")} />
      <div className="flex flex-wrap items-start justify-between gap-4 mb-5">
        <div>
          <p className="text-[11px] uppercase tracking-[0.12em] text-[#64748B] font-[700] mb-1">Staff records</p>
          <h1
            className="text-[40px] leading-[1.1] font-[700] text-[#15172A] m-0"
            style={{ fontFamily: "var(--serif, Georgia, serif)", letterSpacing: "-0.02em" }}
          >
            Staff{" "}
            <span
              className="italic font-[400] text-[var(--brand,#6D4AFF)]"
              style={{ fontFamily: "var(--serif, Georgia, serif)" }}
            >
              list &amp; Onboarding
            </span>
          </h1>
          <p className="text-[14px] text-[#64748B] mt-1 max-w-[640px]">
            Department parent accordions with staff child rows, fast filters, and profile details in a side hover panel.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <ExportButton name="staff" columns={staffColumns} load={() => staffList}
            className="h-10 px-4 rounded-[11px] border border-[#E8E8EE] bg-white text-[13.5px] font-[600] text-[#15172A] hover:border-[var(--brand,#6D4AFF)] hover:text-[var(--brand,#6D4AFF)]" />
          {can("human_resource.staff.add") && (
            <button
              type="button"
              onClick={() => setImporting(true)}
              className="h-10 px-4 rounded-[11px] border border-[#E8E8EE] bg-white text-[13.5px] font-[600] text-[#15172A] hover:border-[var(--brand,#6D4AFF)] hover:text-[var(--brand,#6D4AFF)]"
            >
              Import
            </button>
          )}
          <button
            type="button"
            onClick={() => { window.location.href = "/hr/onboard"; }}
            className="h-10 px-4 rounded-[11px] bg-[var(--brand,#6D4AFF)] text-white text-[13.5px] font-[700] hover:bg-[var(--strong,#4F35CC)] shadow-[0_8px_18px_-10px_rgba(108,60,225,.7)]"
          >
            Onboard Staff
          </button>
        </div>
      </div>

      {/* Smart Filter */}
      <div className="bg-white border border-[#E8E8EE] rounded-[14px] overflow-hidden mb-3 shadow-[0_4px_12px_-4px_rgba(15,18,34,.08)]">
        <button
          type="button"
          onClick={() => setFilterOpen((o) => !o)}
          className="w-full flex items-center gap-3 px-4 py-3 text-left border-l-4 border-[var(--strong,#4F35CC)]"
          style={{ background: "#FBFAFF" }}
        >
          <ChevronDown
            size={16}
            className={`text-[var(--brand,#6D4AFF)] transition-transform ${filterOpen ? "rotate-180" : "-rotate-90"}`}
          />
          <div className="flex-1 min-w-0">
            <div className="font-[800] text-[14px] text-[#15172A]">Smart Filter &amp; Bulk Actions</div>
            <div className="mt-1 flex gap-2">
              <Chip>{activeFilters ? `${activeFilters} filter${activeFilters > 1 ? "s" : ""} on · ${staffList.length} staff` : "No filters active"}</Chip>
              <Chip tone="violet">Grouped by department</Chip>
            </div>
          </div>
          <span className="text-[12px] text-[#64748B]">{filterOpen ? "Collapse" : "Expand to filter"}</span>
        </button>
        {filterOpen && (
          <div className="px-4 py-4 border-t border-[#EEF0F4] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <Field label="Department">
              <select className={SELECT} value={filters.department} onChange={(e) => changeFilter("department", e.target.value)}>
                <option value="">All departments</option>
                {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
            </Field>
            <Field label="Status">
              <select className={SELECT} value={filters.status} onChange={(e) => changeFilter("status", e.target.value)}>
                <option value="">All</option>
                {optionsOf((s) => s.status).map((v) => <option key={v} value={v}>{v.charAt(0).toUpperCase() + v.slice(1)}</option>)}
              </select>
            </Field>
            <Field label="Employment">
              <select className={SELECT} value={filters.employment} onChange={(e) => changeFilter("employment", e.target.value)}>
                <option value="">All types</option>
                {optionsOf(employmentType).map((v) => <option key={v}>{v}</option>)}
              </select>
            </Field>
            <Field label="Present today">
              <select className={SELECT} value={filters.present} onChange={(e) => changeFilter("present", e.target.value)}>
                <option value="">Any</option>
                <option value="yes">Present</option>
                <option value="no">Absent or on leave</option>
                <option value="unmarked">Not marked yet</option>
              </select>
            </Field>
            <Field label="Bulk import">
              <select className={SELECT} value={filters.files} onChange={(e) => changeFilter("files", e.target.value)}>
                <option value="">Any</option>
                <option value="files">Imported, files needed ({waitingForFiles})</option>
                <option value="all">All imported staff</option>
              </select>
            </Field>
            {activeFilters > 0 && (
              <button type="button" onClick={() => { setFilters(NO_FILTERS); setSelected(new Set()); }} className="justify-self-start text-[12.5px] font-[700] text-[var(--brand,#6D4AFF)]">
                Clear filters
              </button>
            )}
          </div>
        )}
      </div>

      {waitingForFiles > 0 && filters.files !== "files" && (
        <button type="button" onClick={() => { setFilters({ ...NO_FILTERS, files: "files" }); setExpandAllMode(true); setSelected(new Set()); }}
          className="w-full text-left rounded-[14px] px-4 py-3 mb-3 text-[13px] font-[600] text-amber-600 bg-amber-50">
          {waitingForFiles} imported staff still need a photo or signature. Show them
        </button>
      )}
      {importing && (
        <BulkImport what="staff members" path="/api/v1/hr/staff/" sampleName="staff-to-import" onClose={() => setImporting(false)} onImported={refetchStaff} />
      )}

      {/* Search row */}
      <div className="flex flex-wrap items-center gap-3 bg-white border border-[#E8E8EE] rounded-[14px] px-4 py-3 mb-3 shadow-[0_4px_12px_-4px_rgba(15,18,34,.08)]">
        <SearchIcon size={16} className="text-[var(--brand,#6D4AFF)] shrink-0" />
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") runSearch(); }}
          placeholder="Search by name, ID, designation, phone…"
          className="flex-1 min-w-[200px] h-9 outline-none text-[14px] bg-transparent"
        />
        <button
          type="button"
          onClick={runSearch}
          className="h-9 px-4 rounded-[10px] bg-[var(--brand,#6D4AFF)] text-white text-[13px] font-[700] hover:bg-[var(--strong,#4F35CC)]"
        >
          Search
        </button>
        <div className="w-px h-5 bg-[#E8E8EE]" />
        <label className="inline-flex items-center gap-2 text-[12px] font-[700] text-[#5B5E72] cursor-pointer">
          <input
            type="checkbox"
            checked={staffList.length > 0 && selected.size === staffList.length}
            onChange={toggleSelectAll}
            className="accent-[var(--brand,#6D4AFF)]"
          />
          Select all
        </label>
      </div>

      {/* All Staff card */}
      <div className="bg-white border border-[#E8E8EE] rounded-[14px] overflow-hidden shadow-[0_4px_12px_-4px_rgba(15,18,34,.08)]">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-[#EEF0F4]">
          <div>
            <strong className="block text-[14px] text-[#15172A]">All Staff</strong>
            <span className="text-[12px] text-[#64748B]">
              View opens a side hover panel. The table remains full width for large schools.
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={collapseAll}
              className="h-8 px-3 rounded-[9px] border border-[#E8E8EE] bg-white text-[12.5px] font-[600] text-[#15172A] hover:border-[var(--brand,#6D4AFF)] hover:text-[var(--brand,#6D4AFF)]"
            >
              Collapse all
            </button>
            <button
              type="button"
              onClick={expandAll}
              className="h-8 px-3 rounded-[9px] border border-[#E8E8EE] bg-white text-[12.5px] font-[600] text-[#15172A] hover:border-[var(--brand,#6D4AFF)] hover:text-[var(--brand,#6D4AFF)]"
            >
              Expand all
            </button>
          </div>
        </div>

        <div className="p-3 bg-[#FAFAFB]">
          {(deptLoading || staffLoading) && (
            <div className="py-8 text-center text-[#64748B] text-[13px]">Loading staff…</div>
          )}
          {!deptLoading && !staffLoading && grouped.length === 0 && (
            <div className="py-8 text-center text-[#64748B] text-[13px]">
              No staff found{submittedSearch ? ` for "${submittedSearch}"` : ""}.
            </div>
          )}
          {grouped.map((g) => {
            const id = String(g.dept.id);
            const open = expandAllMode ? true : openDeptId === g.dept.id;
            return (
              <DepartmentAccordion
                key={id}
                dept={g.dept}
                staff={g.staff}
                open={open}
                onToggle={() => toggleDept(g.dept.id)}
                selected={selected}
                toggleSelect={toggleSelect}
                selectMany={selectMany}
                onView={setProfile}
              />
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-t border-[#EEF0F4]">
          <span className="text-[12px] text-[#64748B]">
            Department accordions show staff as child table rows.
            {" "}
            <span className="text-[#94A3B8]">
              {totalStaff} staff · {totalActive} active · {totalPresent} present today
            </span>
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={collapseAll}
              className="h-8 px-3 rounded-[9px] border border-[#E8E8EE] bg-white text-[12.5px] font-[600] text-[#15172A] hover:border-[var(--brand,#6D4AFF)] hover:text-[var(--brand,#6D4AFF)]"
            >
              Collapse all
            </button>
          </div>
        </div>
      </div>

      {/* Bulk action bar */}
      {selected.size > 0 && (
        <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-[80] flex items-center gap-2 bg-[#15172A] text-white rounded-full px-4 py-2 shadow-[0_18px_40px_-12px_rgba(15,23,42,.5)]">
          <span className="text-[12.5px] font-[700]">{selected.size} selected</span>
          <span className="w-px h-4 bg-white/20" />
          {bulkMessage && <span className="text-[12px]">{bulkMessage}</span>}
          {can("human_resource.staff.edit") && (
            <BulkBtn disabled={bulkBusy} onClick={() => void deactivateSelected()}>
              {bulkBusy ? "Working..." : confirmDeactivate ? `Yes, deactivate ${selected.size}` : "Deactivate"}
            </BulkBtn>
          )}
          <BulkBtn disabled={bulkBusy} onClick={exportSelected}>Export</BulkBtn>
          <button
            type="button"
            onClick={() => { setSelected(new Set()); setConfirmDeactivate(false); setBulkMessage(""); }}
            className="text-[12px] font-[700] text-white/70 hover:text-white px-2"
          >
            Clear
          </button>
        </div>
      )}

      <ProfileDrawer staff={profile} onClose={() => setProfile(null)} />
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-[10.5px] font-[800] tracking-[0.1em] text-[#94A3B8] uppercase">{label}</span>
      {children}
    </label>
  );
}

function BulkBtn({ children, onClick, disabled }: { children: React.ReactNode; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="h-7 px-3 rounded-full bg-white/10 text-white text-[12px] font-[700] hover:bg-white/20"
    >
      {children}
    </button>
  );
}
