"use client";
import { useState, useMemo, useEffect } from "react";
import { feesApi, listData, scheduleTotal } from "@/lib/fees-api";

// ── Types ──────────────────────────────────────────────────────────────────────
type Category  = "Day Scholar" | "Transport Users" | "Full Boarder" | "Unassigned";
type FilterTab = "all" | "unassigned" | "assigned";
type Schedule  = "Term-wise" | "Monthly" | "Custom";

interface Student { id: string; name: string; admNo: string; category: Category; planAgreed: boolean; }
interface ClassSection { id: string; name: string; students: Student[]; }
interface FeeRow { type: string; schedule: Schedule; howPaid: string; annual: number; }
interface Override { group: string; annual: number; concession?: string; }

// ── Fee data ───────────────────────────────────────────────────────────────────






const INFO_STEPS = [
  { n: 1, title: "Select a fee group",    body: "e.g. Day Scholar, Full Boarder. This determines which fee types apply." },
  { n: 2, title: "Choose an instalment plan", body: "term-wise, monthly, or a custom split. This controls when payments are due." },
  { n: 3, title: "Apply a concession",    body: "if eligible — Merit, Staff Ward, Sibling, etc. Discounts are computed automatically." },
  { n: 4, title: "Save the assignment",   body: "the student moves from Unassigned → Assigned and appears in the Collection tab." },
  { n: 5, title: "Use Bulk Assign",       body: "to process a whole class at once when group and plan are the same for all students." },
];

const SCHEDULE_BADGE: Record<Schedule, { bg: string; color: string; border: string }> = {
  "Term-wise": { bg: "#dcfce7", color: "#15803d", border: "#86efac" },
  "Monthly":   { bg: "#fef3c7", color: "#d97706", border: "#fde68a" },
  "Custom":    { bg: "#fee2e2", color: "#dc2626", border: "#fca5a5" },
};

// ── Mock students ──────────────────────────────────────────────────────────────



const AVATAR_COLORS = ["#6D4AFF","#0E7490","#16a34a","#d97706","#dc2626","#7C3AED","#0284c7","#9333ea","#ca8a04","#059669"];
function avatarBg(name: string) { let h=0; for(const c of name) h=(h*31+c.charCodeAt(0))>>>0; return AVATAR_COLORS[h%AVATAR_COLORS.length]; }
function initials(name: string) { const p=name.trim().split(" "); return (p[0][0]+(p[1]?.[0]??"")).toUpperCase(); }
function fmtRs(n: number)  { return "Rs. "+n.toLocaleString("en-IN"); }
function fmtInr(n: number) { return "₹"+n.toLocaleString("en-IN"); }

// ── Style helpers ──────────────────────────────────────────────────────────────
function primaryBtn(small=false): React.CSSProperties {
  return { height:small?32:38, padding:small?"0 14px":"0 20px", background:"#6D4AFF", color:"#fff", border:"none", borderRadius:small?7:9, fontSize:small?12.5:13, fontWeight:600, cursor:"pointer", whiteSpace:"nowrap", boxShadow:"0 2px 8px rgba(109,74,255,0.20)" };
}
function outlineBtn(small=false): React.CSSProperties {
  return { height:small?32:38, padding:small?"0 14px":"0 16px", background:"#fff", color:"#181B2A", border:"1px solid #E8E8EE", borderRadius:small?7:9, fontSize:small?12.5:13, fontWeight:500, cursor:"pointer", whiteSpace:"nowrap" };
}
const TH: React.CSSProperties = { padding:"11px 16px", fontSize:10.5, fontWeight:700, letterSpacing:"0.07em", color:"#A0A3B8", textAlign:"left", borderBottom:"1px solid #E8E8EE" };
function InfoDot() {
  return <span style={{ display:"inline-flex", alignItems:"center", justifyContent:"center", width:15, height:15, borderRadius:"50%", background:"#E8E8EE", color:"#A0A3B8", fontSize:9.5, fontWeight:700, verticalAlign:"middle", marginLeft:5, flexShrink:0 }}>i</span>;
}

// ── Shared modal shell ─────────────────────────────────────────────────────────
function ModalShell({ onClose, children, maxWidth=640 }: { onClose:()=>void; children:React.ReactNode; maxWidth?:number }) {
  return (
    <div style={{ position:"fixed", inset:0, background:"rgba(14,16,32,0.40)", zIndex:1000, display:"flex", alignItems:"center", justifyContent:"center", padding:24 }} onClick={onClose}>
      <div style={{ background:"#fff", borderRadius:16, width:"100%", maxWidth, boxShadow:"0 24px 64px rgba(0,0,0,0.22)", animation:"modalIn 0.18s ease", maxHeight:"90vh", overflowY:"auto" }} onClick={e=>e.stopPropagation()}>
        {children}
      </div>
    </div>
  );
}
function ModalHeader({ title, subtitle, onClose }: { title:string; subtitle:string; onClose:()=>void }) {
  return (
    <>
      <div style={{ display:"flex", justifyContent:"space-between", alignItems:"flex-start", padding:"18px 20px 14px" }}>
        <div>
          <div style={{ fontSize:16, fontWeight:700, color:"#181B2A", marginBottom:3 }}>{title}</div>
          <div style={{ fontSize:12, color:"#A0A3B8" }}>{subtitle}</div>
        </div>
        <button onClick={onClose} style={{ width:28, height:28, borderRadius:"50%", border:"1px solid #E8E8EE", background:"#fff", display:"flex", alignItems:"center", justifyContent:"center", cursor:"pointer", fontSize:15, color:"#A0A3B8", lineHeight:1 }}>×</button>
      </div>
      <div style={{ height:1, background:"#E8E8EE", margin:"0 20px" }} />
    </>
  );
}
function ModalFooter({ children }: { children:React.ReactNode }) {
  return <div style={{ display:"flex", justifyContent:"flex-end", gap:10, padding:"12px 20px", borderTop:"1px solid #E8E8EE" }}>{children}</div>;
}

// ── Fee schedule table (shared by Assign + Edit modals) ────────────────────────
type ConcessionOption = { label: string; pct: number };
const KEEP = "Keep the agreed amounts";

function FeeScheduleTable({ group, concession, onGroupChange, onConcessionChange, feeSchedules, concessions, groups, agreed }: {
  group:string; concession:string;
  onGroupChange:(g:string)=>void; onConcessionChange:(c:string)=>void;
  feeSchedules: Record<string, any[]>; concessions: ConcessionOption[];
  groups: any[]; agreed: Record<string, number>;
}) {
  // "Keep" shows what the student already agreed to pay for each fee.
  const rows  = (feeSchedules[group] ?? []).map(r => concession === KEEP && agreed[r.typeId] != null ? { ...r, annual: agreed[r.typeId] } : r);
  const pct   = concessions.find(c => c.label === concession)?.pct ?? 0;
  const total = rows.reduce((s,r) => s + r.annual * (1 - pct), 0);
  return (
    <div style={{ padding:"14px 20px" }}>
      <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:14, marginBottom:18 }}>
        <div>
          <div style={{ fontSize:10, fontWeight:700, letterSpacing:"0.07em", color:"#A0A3B8", marginBottom:6 }}>FEE GROUP</div>
          <select value={group} onChange={e=>onGroupChange(e.target.value)} style={{ width:"100%", height:36, border:"1px solid #E8E8EE", borderRadius:8, padding:"0 10px", fontSize:12.5, background:"#fff", cursor:"pointer" }}>
            {groups.map(g=><option key={g.id} value={g.name}>{g.name}</option>)}
          </select>
        </div>
        <div>
          <div style={{ fontSize:10, fontWeight:700, letterSpacing:"0.07em", color:"#A0A3B8", marginBottom:6 }}>CONCESSION</div>
          <select value={concession} onChange={e=>onConcessionChange(e.target.value)} style={{ width:"100%", height:36, border:"1px solid #E8E8EE", borderRadius:8, padding:"0 10px", fontSize:12.5, background:"#fff", cursor:"pointer" }}>
            {concessions.map(c=><option key={c.label}>{c.label}</option>)}
          </select>
        </div>
      </div>
      <div style={{ border:"1px solid #E8E8EE", borderRadius:10, overflow:"hidden" }}>
        <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", padding:"10px 14px", background:"#F8F8FB", borderBottom:"1px solid #E8E8EE" }}>
          <div style={{ fontSize:11, fontWeight:700, color:"#181B2A", letterSpacing:"0.04em" }}>FEE SCHEDULE — {group.toUpperCase()}</div>
          <div style={{ fontSize:10.5, color:"#A0A3B8" }}>Defined in Fee Configuration · read-only</div>
        </div>
        <div style={{ display:"grid", gridTemplateColumns:"1.6fr 1fr 1.4fr auto", padding:"8px 14px", background:"#FAFAFA", borderBottom:"1px solid #E8E8EE" }}>
          {["Fee Type","Payment Schedule","How it's paid","Annual Total"].map(h=>(
            <div key={h} style={{ fontSize:10, fontWeight:600, color:"#A0A3B8" }}>{h}</div>
          ))}
        </div>
        {rows.length === 0 ? (
          <div style={{ padding:"20px 14px", textAlign:"center", color:"#A0A3B8", fontSize:12.5 }}>
            No fee schedule configured for this group yet.
          </div>
        ) : rows.map((row: any, i: number)=>{
          const b=SCHEDULE_BADGE[row.schedule as keyof typeof SCHEDULE_BADGE] || { bg: "#fff", color: "#000", border: "#ccc" };
          return (
            <div key={row.type} style={{ display:"grid", gridTemplateColumns:"1.6fr 1fr 1.4fr auto", padding:"10px 14px", alignItems:"center", borderBottom:i<rows.length-1?"1px solid #F0F0F0":"none", background:"#fff" }}>
              <div style={{ fontSize:12.5, color:"#181B2A" }}>{row.type}</div>
              <div><span style={{ fontSize:10.5, fontWeight:600, padding:"2px 9px", borderRadius:20, background:b.bg, color:b.color, border:`1px solid ${b.border}` }}>{row.schedule}</span></div>
              <div style={{ fontSize:12, color:"#5B5E72" }}>{row.howPaid}</div>
              <div style={{ fontSize:12.5, fontWeight:600, color:"#181B2A", textAlign:"right", minWidth:66 }}>
                {pct > 0
                  ? <><span style={{ textDecoration:"line-through", color:"#A0A3B8", fontSize:11, marginRight:5 }}>{fmtInr(row.annual)}</span>{fmtInr(row.annual * (1 - pct))}</>
                  : fmtInr(row.annual)
                }
              </div>
            </div>
          );
        })}
        <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", padding:"11px 14px", borderTop:"2px solid #E8E8EE", background:"#F8F8FB" }}>
          <div style={{ fontSize:12.5, fontWeight:700, color:"#181B2A" }}>Annual fees for this group</div>
          <div style={{ fontSize:13.5, fontWeight:700, color:"#181B2A" }}>{fmtInr(total)}</div>
        </div>
      </div>
      <p style={{ margin:"12px 0 0", fontSize:11.5, color:"#A0A3B8", lineHeight:1.6, fontStyle:"italic" }}>
        Each fee type&apos;s payment schedule is set in Fee Configuration. To customise a schedule for this student, edit the student → Fee plan.
      </p>
    </div>
  );
}

// ── Component ─────────────────────────────────────────────────────────────────
export default function FeesAssignmentPanel() {
  const [students, setStudents] = useState<any[]>([]);
  const [classes, setClasses] = useState<any[]>([]);
  const [assignments, setAssignments] = useState<any[]>([]);
  const [groups, setGroups] = useState<any[]>([]);
  const [schedules, setSchedules] = useState<any[]>([]);
  const [feeTypes, setFeeTypes] = useState<any[]>([]);
  const [rules, setRules] = useState<any[]>([]);
  const [yearFilter, setYearFilter] = useState("");
  const [years, setYears] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const fetchDynamicData = async (yearParam?: string | null) => {
    setLoading(true);
    try {
      let yearId: number | undefined = undefined;
      if (yearParam == null) {
        const yearsRes = await feesApi.listAcademicYears();
        const yearsData = listData(yearsRes);
        setYears(yearsData);
        const current = yearsData.find((y: any) => y.is_current) || yearsData[0];
        yearId = current?.id ?? undefined;
        if (yearId !== undefined) setYearFilter(String(yearId));
        // return early — lists will be loaded when yearFilter is set
        return;
      }

      yearId = yearParam ? Number(yearParam) : undefined;

      const results = await Promise.allSettled([
        feesApi.listStudents({ academic_year: yearId }),
        feesApi.listClasses({ academic_year: yearId }),
        feesApi.listAssignments({ academic_year: yearId }),
        feesApi.listGroups({ academic_year: yearId }),
        feesApi.listSchedules({ academic_year: yearId }),
        feesApi.listTypes({ page_size: 500 }),
        feesApi.listConcessionRules({ page_size: 200 }),
      ]);
      const [stRes, clRes, asgnRes, grpRes, schRes, typeRes, ruleRes] = results;
      if (ruleRes.status === "fulfilled") setRules(listData(ruleRes.value));

      if (stRes.status === "fulfilled") {
        let studentsData = listData(stRes.value);
        // fallback: try without academic_year if empty
        if ((studentsData || []).length === 0) {
          try {
            const raw = await feesApi.listStudents();
            studentsData = listData(raw);
          } catch (e) {
            console.warn("Students fallback failed", e);
          }
        }
        setStudents(studentsData);
      } else {
        console.error("Failed to load students", stRes.reason);
        setStudents([]);
      }

      if (clRes.status === "fulfilled") {
        let classesData = listData(clRes.value);
        if ((classesData || []).length === 0) {
          try {
            const raw = await feesApi.listClasses();
            classesData = listData(raw);
          } catch (e) {
            console.warn("Classes fallback failed", e);
          }
        }
        setClasses(classesData);
      } else {
        console.error("Failed to load classes", clRes.reason);
        setClasses([]);
      }

      if (asgnRes.status === "fulfilled") {
        setAssignments(listData(asgnRes.value));
      } else {
        console.error("Failed to load fee assignments", asgnRes.reason);
        setAssignments([]);
      }

      if (grpRes.status === "fulfilled") {
        const groupsData = listData(grpRes.value);
        setGroups(groupsData);
      } else {
        console.error("Failed to load fee groups", grpRes.reason);
        setGroups([]);
      }

      if (schRes.status === "fulfilled") {
        setSchedules(listData(schRes.value));
      } else {
        console.error("Failed to load fee schedules", schRes.reason);
        setSchedules([]);
      }

      if (typeRes.status === "fulfilled") {
        const typesData = listData(typeRes.value);
        setFeeTypes(typesData);
      } else {
        console.error("Failed to load fee types", typeRes.reason);
        setFeeTypes([]);
      }
    } catch (err) {
      console.error(err);
      setStudents([]);
      setClasses([]);
      setAssignments([]);
      setGroups([]);
      setSchedules([]);
      setFeeTypes([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchDynamicData();
  }, []);

  const FEE_SCHEDULES = useMemo(() => {
    const map: Record<string, FeeRow[]> = {};
    const feeTypeNameById = new Map(
      feeTypes.map((t) => [String(t.id), t.name || t.fee_type_name || `Fee Type #${t.id}`])
    );
    groups.forEach(g => {
      const gScheds = schedules.filter(s => String(s.fee_group) === String(g.id));
      map[g.name] = gScheds.map(s => ({
        typeId: String(typeof s.fee_type === "object" && s.fee_type !== null ? (s.fee_type as any).id : s.fee_type),
        type:
          s.fee_type_name ||
          (typeof s.fee_type === "object" && s.fee_type !== null
            ? (s.fee_type as any).name
            : feeTypeNameById.get(String(s.fee_type)) || `Fee Type #${s.fee_type}`),
        schedule: s.collection_frequency || "Term-wise",
        howPaid: "From config",
        annual: scheduleTotal(s)
      }));
    });
    return map;
  }, [groups, schedules, feeTypes]);

  const ANNUAL_FEE = useMemo(() => {
    const map: Record<string, number | null> = { Unassigned: null };
    groups.forEach(g => {
      map[g.name] = (FEE_SCHEDULES[g.name] || []).reduce((s, r) => s + r.annual, 0);
    });
    return map;
  }, [FEE_SCHEDULES, groups]);

  // Deduped assignments: latest record per student + fee + due date (handles stale duplicates in DB).
  const LATEST_ASSIGNMENTS = useMemo(() => {
    const latest: Record<string, any> = {};
    assignments.forEach((a: any) => {
      const key = `${a.student}-${a.fees_type}-${a.due_date}`;
      if (!latest[key] || Number(a.id) > Number(latest[key].id)) {
        latest[key] = a;
      }
    });
    return Object.values(latest);
  }, [assignments]);

  // What each student really has to pay this year, after discount and concession.
  const STUDENT_NET_ANNUAL = useMemo(() => {
    const map: Record<string, number> = {};
    LATEST_ASSIGNMENTS.forEach((a: any) => {
      const sid = String(a.student);
      const net = parseFloat(a.amount || '0')
                - parseFloat(a.discount_amount || '0')
                - parseFloat(a.concession_amount || '0');
      map[sid] = (map[sid] || 0) + net;
    });
    return map;
  }, [LATEST_ASSIGNMENTS]);

  // The concessions set up in Fee Configuration, for this year.
  const CONCESSIONS = useMemo<ConcessionOption[]>(() => [
    { label: "None", pct: 0 },
    ...rules
      .filter(r => (r.status ?? "Active") === "Active" && (!r.academic_year || String(r.academic_year) === yearFilter))
      .map(r => ({ label: `${r.name} (${parseFloat(r.discount_percentage || "0")}%)`, pct: parseFloat(r.discount_percentage || "0") / 100 })),
  ], [rules, yearFilter]);

  const CLASS_DATA = useMemo(() => {
    const classMap = new Map<string, ClassSection>();
    classes.forEach(c => classMap.set(c.id.toString(), { id: c.id.toString(), name: c.name, students: [] }));
    
    students.forEach(st => {
      const clsId = st.current_class?.toString() || "unassigned";
      if (!classMap.has(clsId)) {
        classMap.set(clsId, { id: clsId, name: st.current_class_name || "Unassigned", students: [] });
      }
      
      // Use String() — API can return IDs as number or string (same fix as CollectionPanel)
      const stAsgns = assignments.filter(a => String(a.student) === String(st.id));
      const isAssigned = stAsgns.length > 0;
      let cat = "Unassigned";
      if (isAssigned) {
         const asgn = stAsgns[0];
         const sched = schedules.find(s =>
           String(typeof s.fee_type === "object" && s.fee_type !== null ? (s.fee_type as any).id : s.fee_type) === String(asgn.fees_type)
         );
         if (sched) {
            const grp = groups.find(g => String(g.id) === String(sched.fee_group));
            if (grp) cat = grp.name;
         } else {
            cat = "Assigned";
         }
      }
      
      classMap.get(clsId)!.students.push({
        id: st.id.toString(),
        name: `${st.first_name || ""} ${st.last_name || ""}`.trim(),
        admNo: st.admission_no || `ID-${st.id}`,
        category: cat as any,
        planAgreed: isAssigned
      });
    });
    return Array.from(classMap.values()).filter(c => c.students.length > 0);
  }, [classes, students, assignments, groups, schedules]);

  const TOTAL_STUDENTS = CLASS_DATA.reduce((s, c) => s + c.students.length, 0);

  // Filters
  const [search, setSearch]           = useState("");
  const [classFilter, setClassFilter] = useState("all");
  const [groupFilter, setGroupFilter] = useState("all");
  const [tab, setTab]                 = useState<FilterTab>("all");
  const [expanded, setExpanded]       = useState<Set<string>>(new Set(["6a"]));
  const [selected, setSelected]       = useState<Set<string>>(new Set());
  const [toast, setToast]             = useState("");

  // Session assignments (tracks UI-level changes)
  const [overrides, setOverrides] = useState<Record<string, Override>>({});

  // Assign / Edit modal
  const [assignModal, setAssignModal] = useState<{ student: Student; clsName: string; isEdit: boolean } | null>(null);
  const [modalGroup, setModalGroup]           = useState("Day Scholar");
  const [modalConcession, setModalConcession] = useState("None");

  // Change due date modal
  const [dueModal, setDueModal]   = useState<Student | null>(null);
  const [newDueDate, setNewDueDate] = useState("");
  const [dueReason, setDueReason] = useState("");

  // Bulk Assign modal
  const [bulkModal, setBulkModal] = useState<{ clsId: string; clsName: string } | null>(null);
  const [bulkClass, setBulkClass] = useState("all");
  const [bulkGroup, setBulkGroup] = useState("Day Scholar");

  // Info modal
  const [showInfoModal, setShowInfoModal] = useState(false);

  const showToast = (msg: string) => { setToast(msg); setTimeout(()=>setToast(""),3000); };

  useEffect(() => {
    if (yearFilter) fetchDynamicData(yearFilter);
  }, [yearFilter]);

  // Helper — effective category for a student (accounts for session overrides)
  const effectiveCat = (st: Student): string => overrides[st.id]?.group ?? (st.category === "Unassigned" ? "Unassigned" : st.category);
  const isAssigned   = (st: Student): boolean => overrides[st.id] !== undefined || st.category !== "Unassigned";

  // Dynamic stats
  const stats = useMemo(()=>{
    let asgn=0;
    for(const cls of CLASS_DATA) for(const st of cls.students) if(isAssigned(st)) asgn++;
    return { assigned:asgn, unassigned:TOTAL_STUDENTS-asgn, total:TOTAL_STUDENTS };
  // CLASS_DATA and TOTAL_STUDENTS must be deps so stats refresh when API data arrives
  },[CLASS_DATA, TOTAL_STUDENTS, overrides]);

  // Filtered class list
  const filteredClasses = useMemo(()=>{
    const q=search.toLowerCase();
    return CLASS_DATA
      .filter(cls=>classFilter==="all"||cls.id===classFilter)
      .map(cls=>({
        ...cls,
        students: cls.students.filter(st=>{
          const eCat   = effectiveCat(st);
          const asgnd  = isAssigned(st);
          const mSearch= !q||st.name.toLowerCase().includes(q)||st.admNo.toLowerCase().includes(q);
          const mTab   = tab==="all"||(tab==="unassigned"?!asgnd:asgnd);
          const mGroup = groupFilter==="all"||eCat===groupFilter;
          return mSearch&&mTab&&mGroup;
        }),
      }))
      .filter(cls=>cls.students.length>0);
  // CLASS_DATA must be a dep so the list re-renders when API data arrives
  },[CLASS_DATA, search,classFilter,groupFilter,tab,overrides]);

  // Actions
  const openAssignModal = (st: Student, clsName: string) => { const firstGroup = groups[0]?.name ?? ""; setAssignModal({student:st,clsName,isEdit:false}); setModalGroup(firstGroup); setModalConcession("None"); };
  const openEditModal   = (st: Student, clsName: string) => {
    setAssignModal({student:st,clsName,isEdit:true});
    setModalGroup((overrides[st.id]?.group ?? st.category) as string);
    setModalConcession(KEEP);
  };
  const openDueModal    = (st: Student)                   => { setDueModal(st); setNewDueDate(""); setDueReason(""); };
  const agreedFor = (id: string) => {
    const agreed: Record<string, number> = {};
    LATEST_ASSIGNMENTS.filter((a: any) => String(a.student) === id).forEach((a: any) => {
      agreed[a.fees_type] = (agreed[a.fees_type] || 0) + parseFloat(a.amount || "0") - parseFloat(a.discount_amount || "0") - parseFloat(a.concession_amount || "0");
    });
    return agreed;
  };
  const openBulkModal   = (clsId: string, clsName: string) => { const firstGroup = groups[0]?.name ?? ""; setBulkModal({clsId,clsName}); setBulkClass(clsId); setBulkGroup(firstGroup); };

  const confirmAssign = async () => {
    if(!assignModal) return;
    const rows = FEE_SCHEDULES[modalGroup]??[];

    // Validate pre-conditions before attempting any DB write
    if (!yearFilter) {
      showToast("Please select an academic year before saving.");
      return;
    }

    // Find ALL fee schedules for the selected group (one per fee type)
    const grp = groups.find(g => g.name === modalGroup);
    // Use String() comparison — API can return IDs as number or string depending on serializer
    const matchingSchedules = grp ? schedules.filter(s => String(s.fee_group) === String(grp.id)) : [];

    if (matchingSchedules.length === 0) {
      showToast(`No fee schedules found for "${modalGroup}". Please create fee schedules for this group first (Fee Schedules section).`);
      return;
    }

    setSaving(true);
    const errors: string[] = [];
    // Track fee_types processed in this run so multiple schedules for the same fee_type
    // (e.g. two installment rows) don't create duplicate assignments.
    const processedFeeTypes = new Set<number>();
    try {
      // Moving to another group: the old group's fees come off, or the student is charged for both.
      const newTypes = new Set(matchingSchedules.map(s => String(typeof s.fee_type === 'object' && s.fee_type !== null ? (s.fee_type as any).id : s.fee_type)));
      const oldGroup = groups.find(g => g.name === effectiveCat(assignModal.student));
      if (assignModal.isEdit && oldGroup && String(oldGroup.id) !== String(grp.id)) {
        for (const old of assignments.filter(a => String(a.student) === String(assignModal.student.id) && !newTypes.has(String(a.fees_type)))) {
          if (String(feeTypes.find(t => String(t.id) === String(old.fees_type))?.fees_group) !== String(oldGroup.id)) continue;
          try {
            await feesApi.deleteAssignment(old.id, `Fee group changed from ${oldGroup.name} to ${grp.name}.`);
          } catch (e) {
            errors.push(`${old.fees_type_name || "Old fee"} stays: ${e instanceof Error ? e.message : "could not be removed"}`);
          }
        }
      }
      for (const matchingSchedule of matchingSchedules) {
        const feeTypeId = typeof matchingSchedule.fee_type === 'object' && matchingSchedule.fee_type !== null
          ? (matchingSchedule.fee_type as any).id
          : Number(matchingSchedule.fee_type);

        if (processedFeeTypes.has(feeTypeId)) continue;
        processedFeeTypes.add(feeTypeId);

        const existing = LATEST_ASSIGNMENTS.filter(
          (a: any) => String(a.student) === String(assignModal.student.id) &&
               String(a.fees_type) === String(feeTypeId)
        );
        const existingAsgn = existing[0];

        if (existingAsgn && modalConcession === KEEP) continue;

        const rawAmount = scheduleTotal(matchingSchedule);
        const concPct   = CONCESSIONS.find(c => c.label === modalConcession)?.pct ?? 0;
        const concAmt   = (rawAmount * concPct).toFixed(2);

        // A fee split into terms keeps each term's amount; only the concession changes.
        if (existing.length > 1) {
          for (const term of existing as any[]) {
            try {
              await feesApi.updateAssignment(term.id, {
                discount_amount: "0.00", concession_amount: (parseFloat(term.amount || "0") * concPct).toFixed(2), reason: `Concession: ${modalConcession}.`,
              });
            } catch (itemErr: any) {
              errors.push(`${term.fees_type_name || feeTypeId}: ${itemErr?.message || String(itemErr)}`);
            }
          }
          continue;
        }

        const payload: Record<string, unknown> = {
          academic_year:     Number(yearFilter),
          student:           Number(assignModal.student.id),
          fees_type:         feeTypeId,
          amount:            rawAmount.toFixed(2),
          discount_amount:   '0.00',
          concession_amount: concAmt,
          by_schedule:       true,
          reason:            modalConcession === "None" || modalConcession === KEEP ? "" : `Concession: ${modalConcession}.`,
        };
        if (matchingSchedule.due_date) payload.due_date = matchingSchedule.due_date;

        try {
          if (existingAsgn) {
            await feesApi.updateAssignment(existingAsgn.id, payload);
          } else {
            await feesApi.createAssignment(payload);
          }
        } catch (itemErr: any) {
          const msg = itemErr?.message || String(itemErr);
          console.error(`Failed for fee type ${feeTypeId}:`, itemErr);
          errors.push(`${matchingSchedule.fee_type_name || feeTypeId}: ${msg}`);
        }
      }

      // Refresh assignments from backend so stats reflect DB truth
      const fresh = await feesApi.listAssignments({ academic_year: Number(yearFilter) });
      const freshData = listData(fresh);
      setAssignments(freshData);
    } catch (err) {
      console.error('Failed to save assignments:', err);
      showToast(err instanceof Error ? err.message : 'Save failed');
      setSaving(false);
      return;
    } finally {
      setSaving(false);
    }

    if (errors.length > 0) {
      showToast(`Partial save — ${errors.length} fee type(s) failed: ${errors[0]}`);
      return;
    }

    // The list now shows what was saved
    setOverrides(prev => { const next = { ...prev }; delete next[assignModal.student.id]; return next; });
    setAssignModal(null);
    showToast(`${assignModal.isEdit?"Assignment updated":"Fees assigned"} for ${assignModal.student.name} — ${modalGroup}.`);
  };

  // Gives this student more (or less) time for everything not fully paid yet.
  const confirmDueDate = async () => {
    if (!dueModal || saving) return;
    if (!newDueDate) { showToast("Choose the new due date."); return; }
    if (!dueReason.trim()) { showToast("Enter the reason."); return; }
    const unpaid = LATEST_ASSIGNMENTS.filter((a: any) => String(a.student) === dueModal.id && a.status !== "paid");
    if (unpaid.length === 0) { showToast("Everything is already paid."); return; }
    // More time for what is due before the new date; later months and terms keep their own dates.
    const earlier = unpaid.filter((a: any) => String(a.due_date) < newDueDate);
    const open = earlier.length > 0 ? earlier : unpaid;
    setSaving(true);
    let failed = "";
    for (const a of open) {
      try {
        await feesApi.updateAssignment(a.id, { due_date: newDueDate, reason: dueReason.trim() });
      } catch (e) {
        failed = `${a.fees_type_name || "A fee"} was not changed: ${e instanceof Error ? e.message : "please try again"}`;
      }
    }
    try {
      setAssignments(listData(await feesApi.listAssignments({ academic_year: Number(yearFilter) })));
    } catch { /* the list refreshes on the next load */ }
    setSaving(false);
    if (failed) { showToast(failed); return; }
    setDueModal(null);
    showToast(`New due date saved for ${dueModal.name}: ${open.length} fee${open.length === 1 ? "" : "s"}.`);
  };

  const confirmBulkAssign = async () => {
    if (!yearFilter) {
      showToast("Please select an academic year before bulk assigning.");
      return;
    }

    const targetIds = bulkClass === "all" ? CLASS_DATA.map(c => c.id) : [bulkClass];
    const rows = FEE_SCHEDULES[bulkGroup] ?? [];
    const total = rows.reduce((s, r) => s + r.annual, 0);

    const grp = groups.find(g => g.name === bulkGroup);
    const matchingSchedules = grp ? schedules.filter(s => String(s.fee_group) === String(grp.id)) : [];

    if (matchingSchedules.length === 0) {
      showToast(`No fee schedules found for "${bulkGroup}". Please create fee schedules for this group first.`);
      return;
    }

    // If specific rows are checked, assign only those students.
    // Otherwise, assign to ALL unassigned students in the target class(es).
    const hasSelection = selected.size > 0;
    const unassignedStudents: Student[] = [];
    for (const cls of CLASS_DATA) {
      if (!targetIds.includes(cls.id)) continue;
      for (const st of cls.students) {
        if (hasSelection && !selected.has(st.id)) continue; // skip non-selected rows when a selection exists
        if (!isAssigned(st)) unassignedStudents.push(st);
      }
    }

    if (unassignedStudents.length === 0) {
      showToast(hasSelection
        ? "All selected students are already assigned."
        : `All students in ${bulkClass === "all" ? "all classes" : "this class"} are already assigned.`
      );
      return;
    }

    setSaving(true);
    let successCount = 0;
    const errors: string[] = [];

    try {
      for (const st of unassignedStudents) {
        // Track fee_types already processed for this student in this run
        // so duplicate schedules for the same fee_type don't create duplicate assignments.
        const processedFeeTypes = new Set<number>();
        for (const matchingSchedule of matchingSchedules) {
          const feeTypeId = typeof matchingSchedule.fee_type === 'object' && matchingSchedule.fee_type !== null
            ? (matchingSchedule.fee_type as any).id
            : Number(matchingSchedule.fee_type);

          if (processedFeeTypes.has(feeTypeId)) continue;
          processedFeeTypes.add(feeTypeId);

          const existingAsgn = assignments.find(
            a => String(a.student) === String(st.id) &&
                 String(a.fees_type) === String(feeTypeId)
          );

          if (existingAsgn) continue; // skip already-assigned

          const payload = {
            academic_year:     Number(yearFilter),
            student:           Number(st.id),
            fees_type:         feeTypeId,
            due_date:          matchingSchedule.due_date,
            amount:            scheduleTotal(matchingSchedule).toFixed(2),
            discount_amount:   '0.00',
            concession_amount: '0.00',
            by_schedule:       true,
          };

          try {
            await feesApi.createAssignment(payload);
            successCount++;
          } catch (itemErr: any) {
            errors.push(`${st.name}: ${itemErr?.message || String(itemErr)}`);
          }
        }
      }

      // Refresh from backend
      const fresh = await feesApi.listAssignments({ academic_year: Number(yearFilter) });
      setAssignments(listData(fresh));

      // Update local UI overrides for the successfully processed students
      const newOv: Record<string, Override> = {};
      for (const st of unassignedStudents) newOv[st.id] = { group: bulkGroup, annual: total };
      setOverrides(prev => ({ ...prev, ...newOv }));
    } catch (err) {
      console.error('Bulk assign failed:', err);
      showToast(err instanceof Error ? err.message : 'Bulk assign failed');
      setSaving(false);
      return;
    } finally {
      setSaving(false);
    }

    setBulkModal(null);
    setSelected(new Set()); // clear row checkboxes after assign
    if (errors.length > 0) {
      showToast(`Bulk assign: ${successCount} succeeded, ${errors.length} failed — ${errors[0]}`);
    } else {
      showToast(`Bulk assigned ${unassignedStudents.length} student(s) to ${bulkGroup}.`);
    }
  };

  const toggleExpand = (id:string)=>setExpanded(prev=>{const n=new Set(prev);n.has(id)?n.delete(id):n.add(id);return n;});
  const toggleSelect = (id:string)=>setSelected(prev=>{const n=new Set(prev);n.has(id)?n.delete(id):n.add(id);return n;});
  const toggleSelectAll=(students:Student[],all:boolean)=>setSelected(prev=>{const n=new Set(prev);students.forEach(s=>all?n.delete(s.id):n.add(s.id));return n;});

  const TABS = [
    {key:"all"        as FilterTab, label:`All ${stats.total}`},
    {key:"unassigned" as FilterTab, label:`Unassigned ${stats.unassigned}`},
    {key:"assigned"   as FilterTab, label:`Assigned ${stats.assigned}`},
  ];


  return (
    <>
      <style>{`
        @keyframes fadeIn  { from{opacity:0;transform:translateY(-4px)} to{opacity:1;transform:translateY(0)} }
        @keyframes toastUp { from{opacity:0;transform:translateY(8px)}  to{opacity:1;transform:translateY(0)} }
        @keyframes modalIn { from{opacity:0;transform:scale(0.96)}       to{opacity:1;transform:scale(1)}     }
        .fa-row:hover { background:#FAFAFF !important; }
      `}</style>

      {/* ── Page header ─────────────────────────────────────────────── */}
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",marginBottom:20}}>
        <div>
          <div style={{fontSize:11,fontWeight:700,letterSpacing:"0.09em",color:"#6D4AFF",marginBottom:6,textTransform:"uppercase"}}>Student Fee Mapping</div>
          <h1 style={{margin:"0 0 8px",fontSize:32,fontWeight:700,color:"#181B2A",lineHeight:1.1}}>Fee Assignment</h1>
          <p style={{margin:0,fontSize:14,color:"#A0A3B8"}}>Assign fee structures to students class by class, with concession and override support.</p>
        </div>
        <div style={{display:"flex",gap:10,alignItems:"center",marginTop:8}}>
          <button
            onClick={()=>setShowInfoModal(true)}
            style={{width:34,height:34,borderRadius:"50%",border:"1.5px solid #E8E8EE",background:"#fff",color:"#6D4AFF",display:"flex",alignItems:"center",justifyContent:"center",cursor:"pointer",fontSize:14,fontWeight:700}}
          >i</button>
          <button style={primaryBtn()} onClick={()=>openBulkModal("all","All Classes")}>+ Bulk Assign</button>
        </div>
      </div>

      {/* ── Stats bar ────────────────────────────────────────────────── */}
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",padding:"14px 20px",background:"#fff",border:"1px solid #E8E8EE",borderRadius:"10px 10px 0 0",borderBottom:"none"}}>
        <div style={{fontSize:13.5,color:"#5B5E72"}}>
          <span style={{fontWeight:700,color:"#181B2A"}}>{stats.assigned}</span>{" assigned · "}
          <span style={{fontWeight:700,color:"#F59E0B"}}>{stats.unassigned}</span>{" unassigned · "}
          <span style={{fontWeight:700,color:"#181B2A"}}>{stats.total}</span>{" total students"}
        </div>
        <button style={{...outlineBtn(true),fontSize:13,color:"#6D4AFF",borderColor:"#c4b5fd"}} onClick={()=>openBulkModal("all","All Classes")}>
          Assign all unassigned →
        </button>
      </div>
      <div style={{height:3,background:"linear-gradient(90deg,#F59E0B,#FCD34D 50%,#FEF3C7)"}}/>

      {/* ── Filters ──────────────────────────────────────────────────── */}
      <div style={{background:"#fff",border:"1px solid #E8E8EE",borderTop:"none",borderRadius:"0 0 10px 10px",padding:"16px 20px",display:"flex",gap:16,alignItems:"flex-end"}}>
        <div style={{flex:1}}>
          <div style={{fontSize:10.5,fontWeight:700,letterSpacing:"0.07em",color:"#A0A3B8",marginBottom:7}}>SEARCH</div>
          <div style={{position:"relative"}}>
            <span style={{position:"absolute",left:12,top:"50%",transform:"translateY(-50%)",fontSize:15,pointerEvents:"none"}}>🔍</span>
            <input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Name or admission number..."
              style={{width:"100%",height:40,border:"1px solid #E8E8EE",borderRadius:9,paddingLeft:38,paddingRight:12,fontSize:13.5,boxSizing:"border-box"}}/>
          </div>
        </div>
        <div style={{minWidth:120}}>
          <div style={{fontSize:10.5,fontWeight:700,letterSpacing:"0.07em",color:"#A0A3B8",marginBottom:7}}>YEAR</div>
          <select value={yearFilter} onChange={e=>setYearFilter(e.target.value)} style={{height:40,border:"1px solid #E8E8EE",borderRadius:9,padding:"0 12px",fontSize:13.5,background:"#fff",cursor:"pointer",width:"100%"}}>
            {years.map(y=><option key={y.id} value={String(y.id)}>{y.name}</option>)}
          </select>
        </div>
        <div style={{minWidth:150}}>
          <div style={{fontSize:10.5,fontWeight:700,letterSpacing:"0.07em",color:"#A0A3B8",marginBottom:7}}>CLASS</div>
          <select value={classFilter} onChange={e=>setClassFilter(e.target.value)} style={{height:40,border:"1px solid #E8E8EE",borderRadius:9,padding:"0 12px",fontSize:13.5,background:"#fff",cursor:"pointer",width:"100%"}}>
            <option value="all">All Classes</option>
            {CLASS_DATA.map(c=><option key={c.id} value={c.id}>{c.name.replace("Class ","")}</option>)}
          </select>
        </div>
        <div style={{minWidth:160}}>
          <div style={{fontSize:10.5,fontWeight:700,letterSpacing:"0.07em",color:"#A0A3B8",marginBottom:7}}>FEE GROUP</div>
          <select value={groupFilter} onChange={e=>setGroupFilter(e.target.value)} style={{height:40,border:"1px solid #E8E8EE",borderRadius:9,padding:"0 12px",fontSize:13.5,background:"#fff",cursor:"pointer",width:"100%"}}>
            <option value="all">All Groups</option>
            {groups.map(g=><option key={g.id} value={g.name}>{g.name}</option>)}
          </select>
        </div>
      </div>

      {/* ── Tabs ─────────────────────────────────────────────────────── */}
      <div style={{display:"flex",gap:8,margin:"16px 0"}}>
        {TABS.map(t=>(
          <button key={t.key} onClick={()=>setTab(t.key)} style={{height:36,padding:"0 18px",border:tab===t.key?"none":"1px solid #E8E8EE",borderRadius:20,background:tab===t.key?"#6D4AFF":"#fff",color:tab===t.key?"#fff":"#5B5E72",fontSize:13,fontWeight:600,cursor:"pointer",boxShadow:tab===t.key?"0 2px 8px rgba(109,74,255,0.22)":"none",transition:"all 0.15s"}}>
            {t.label}
          </button>
        ))}
      </div>

      {/* ── Class sections ───────────────────────────────────────────── */}
      <div style={{display:"flex",flexDirection:"column",gap:12}}>
        {filteredClasses.map(cls=>{
          const origCls    = CLASS_DATA.find(c=>c.id===cls.id)!;
          const totalCls   = origCls.students.length;
          const asgndCls   = origCls.students.filter(s=>isAssigned(s)).length;
          const isExpanded = expanded.has(cls.id);
          const allSel     = cls.students.length>0&&cls.students.every(s=>selected.has(s.id));

          return (
            <div key={cls.id} style={{background:"#fff",border:"1px solid #E8E8EE",borderRadius:12,overflow:"hidden"}}>
              <div style={{display:"flex",alignItems:"center",padding:"16px 20px",gap:14}}>
                <div style={{width:4,height:44,borderRadius:2,background:"#6D4AFF",flexShrink:0}}/>
                <div style={{flex:1,minWidth:0}}>
                  <div style={{fontSize:15,fontWeight:700,color:"#181B2A",marginBottom:3}}>{cls.name}</div>
                  <div style={{fontSize:12.5,color:"#A0A3B8"}}>{totalCls} students · {asgndCls} assigned · {totalCls-asgndCls} unassigned</div>
                </div>
                <button style={outlineBtn(true)} onClick={()=>openBulkModal(cls.id,cls.name)}>Bulk Assign</button>
                <button onClick={()=>toggleExpand(cls.id)} style={{height:32,padding:"0 14px",border:"1px solid #E8E8EE",borderRadius:7,background:"#fff",color:"#5B5E72",fontSize:12.5,fontWeight:500,cursor:"pointer",display:"flex",alignItems:"center",gap:8}}>
                  {cls.students.length} shown
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" style={{transform:isExpanded?"rotate(180deg)":"rotate(0deg)",transition:"transform 0.2s"}}><polyline points="6 9 12 15 18 9"/></svg>
                </button>
              </div>

              {isExpanded&&(
                <div style={{borderTop:"1px solid #E8E8EE",animation:"fadeIn 0.15s ease"}}>
                  <table style={{width:"100%",borderCollapse:"collapse"}}>
                    <thead>
                      <tr style={{background:"#F8F8FB"}}>
                        <th style={{...TH,width:44}}><input type="checkbox" checked={allSel} onChange={()=>toggleSelectAll(cls.students,allSel)}/></th>
                        <th style={TH}>STUDENT</th>
                        <th style={TH}><span style={{display:"inline-flex",alignItems:"center"}}>PAYMENT SCHEDULES<InfoDot/></span></th>
                        <th style={TH}><span style={{display:"inline-flex",alignItems:"center"}}>ANNUAL TOTAL<InfoDot/></span></th>
                        <th style={TH}><span style={{display:"inline-flex",alignItems:"center"}}>AGREED PLAN<InfoDot/></span></th>
                        <th style={TH}>ACTIONS</th>
                      </tr>
                    </thead>
                    <tbody>
                      {cls.students.map((st,ri)=>{
                        const ov      = overrides[st.id];
                        const asgnd   = isAssigned(st);
                        const eCat    = effectiveCat(st);
                        const annual  = asgnd ? STUDENT_NET_ANNUAL[st.id] ?? ov?.annual ?? null : null;
                        const isSel   = selected.has(st.id);
                        return (
                          <tr key={st.id} className="fa-row" style={{borderBottom:ri<cls.students.length-1?"1px solid #E8E8EE":"none",background:isSel?"#F5F3FF":"#fff"}}>
                            <td style={{padding:"14px 16px",width:44}}><input type="checkbox" checked={isSel} onChange={()=>toggleSelect(st.id)}/></td>
                            <td style={{padding:"14px 16px"}}>
                              <div style={{display:"flex",alignItems:"center",gap:12}}>
                                <div style={{width:36,height:36,borderRadius:"50%",flexShrink:0,background:avatarBg(st.name),color:"#fff",display:"flex",alignItems:"center",justifyContent:"center",fontSize:12.5,fontWeight:700}}>{initials(st.name)}</div>
                                <div>
                                  <div style={{fontSize:13.5,fontWeight:600,color:"#181B2A"}}>{st.name}</div>
                                  <div style={{fontSize:12,color:"#A0A3B8",marginTop:2}}>{st.admNo} · <span style={{color:!asgnd?"#F59E0B":"#5B5E72"}}>{eCat}</span></div>
                                </div>
                              </div>
                            </td>
                            <td style={{padding:"14px 16px"}}>
                              {!asgnd ? <span style={{color:"#A0A3B8",fontSize:15}}>—</span>
                                : <span style={{fontSize:12.5,fontWeight:500,padding:"4px 12px",borderRadius:20,background:"#F0F0F8",color:"#181B2A",border:"1px solid #E0E0F0"}}>Group schedule</span>}
                            </td>
                            <td style={{padding:"14px 16px",fontSize:13.5,fontWeight:annual?600:400,color:annual?"#181B2A":"#A0A3B8"}}>
                              {annual ? fmtRs(annual) : "—"}
                            </td>
                            <td style={{padding:"14px 16px"}}>
                              {st.planAgreed||ov ? (
                                <span style={{fontSize:12.5,fontWeight:600,padding:"4px 12px",borderRadius:20,background:"#dcfce7",color:"#15803d",border:"1px solid #86efac"}}>✓ Plan Agreed</span>
                              ) : (
                                <span style={{fontSize:12.5,fontWeight:500,padding:"4px 12px",borderRadius:20,background:"#F3F4F6",color:"#6B7280"}}>No plan yet</span>
                              )}
                            </td>
                            <td style={{padding:"14px 16px"}}>
                              {!asgnd ? (
                                <button style={primaryBtn(true)} onClick={()=>openAssignModal(st,cls.name)}>Assign →</button>
                              ) : (
                                <div style={{display:"flex",gap:8,flexWrap:"wrap"}}>
                                  <button style={outlineBtn(true)} onClick={()=>openEditModal(st,cls.name)}>Edit Assignment</button>
                                  <button style={outlineBtn(true)} onClick={()=>openDueModal(st)}>Change Due Date</button>
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          );
        })}
        {filteredClasses.length===0&&(
          <div style={{textAlign:"center",padding:"60px 0",color:"#A0A3B8",fontSize:14}}>
            {loading ? "Loading students..." : students.length === 0 ? "No students found. Please check if you have access to this school or if students have been enrolled." : "No students match the current filters."}
          </div>
        )}
      </div>

      {/* ═══════════════════════════════════════════════════════════════ */}
      {/* MODAL 1 — Assign Fees / Edit Assignment                        */}
      {/* ═══════════════════════════════════════════════════════════════ */}
      {assignModal&&(
        <ModalShell onClose={()=>setAssignModal(null)}>
          <ModalHeader
            title={assignModal.isEdit ? "Edit Assignment" : "Assign Fees"}
            subtitle={`${assignModal.student.name} · ${assignModal.student.admNo} · ${assignModal.clsName}`}
            onClose={()=>setAssignModal(null)}
          />
          <FeeScheduleTable
            group={modalGroup} concession={modalConcession}
            onGroupChange={setModalGroup} onConcessionChange={setModalConcession}
            feeSchedules={FEE_SCHEDULES} concessions={assignModal.isEdit ? [{ label: KEEP, pct: 0 }, ...CONCESSIONS] : CONCESSIONS}
            groups={groups} agreed={agreedFor(assignModal.student.id)}
          />
          <ModalFooter>
            <button style={{...outlineBtn(),minWidth:90}} onClick={()=>setAssignModal(null)}>Cancel</button>
            <button style={{...primaryBtn(),minWidth:130,opacity:saving?0.7:1}} onClick={confirmAssign} disabled={saving}>
              {saving ? "Saving…" : assignModal.isEdit ? "Save Changes" : "Assign Fees"}
            </button>
          </ModalFooter>
        </ModalShell>
      )}

      {/* ═══════════════════════════════════════════════════════════════ */}
      {/* MODAL 2 — Change Due Date                                       */}
      {/* ═══════════════════════════════════════════════════════════════ */}
      {dueModal&&(
        <ModalShell onClose={()=>setDueModal(null)}>
          <ModalHeader title="Change Due Date" subtitle={`${dueModal.name} · ${dueModal.admNo}`} onClose={()=>setDueModal(null)}/>
          <div style={{padding:"14px 20px"}}>
            <p style={{margin:"0 0 16px",fontSize:12.5,color:"#5B5E72",lineHeight:1.6}}>
              Applies to every fee this student has not fully paid. The change and the reason are kept in the audit trail.
            </p>
            <label htmlFor="fa-due" style={{display:"block",fontSize:10,fontWeight:700,letterSpacing:"0.08em",color:"#A0A3B8",marginBottom:6}}>NEW DUE DATE</label>
            <input id="fa-due" type="date" value={newDueDate} onChange={e=>setNewDueDate(e.target.value)}
              style={{width:"100%",height:38,border:"1px solid #E8E8EE",borderRadius:8,padding:"0 12px",fontSize:13,boxSizing:"border-box",marginBottom:14}}/>
            <label htmlFor="fa-due-reason" style={{display:"block",fontSize:10,fontWeight:700,letterSpacing:"0.08em",color:"#A0A3B8",marginBottom:6}}>REASON FOR CHANGE</label>
            <textarea id="fa-due-reason" value={dueReason} onChange={e=>setDueReason(e.target.value)} placeholder="e.g. Parent asked for time until 15 June"
              style={{width:"100%",minHeight:70,border:"1px solid #E8E8EE",borderRadius:8,padding:"10px 12px",fontSize:12.5,resize:"vertical",boxSizing:"border-box",fontFamily:"inherit"}}/>
          </div>
          <ModalFooter>
            <button style={{...outlineBtn(),minWidth:90}} onClick={()=>setDueModal(null)}>Cancel</button>
            <button style={{...primaryBtn(),minWidth:140,opacity:saving?0.7:1}} onClick={()=>void confirmDueDate()} disabled={saving}>{saving?"Saving…":"Save Due Date"}</button>
          </ModalFooter>
        </ModalShell>
      )}

      {/* ═══════════════════════════════════════════════════════════════ */}
      {/* MODAL 3 & 4 — Bulk Assign Fees                                  */}
      {/* ═══════════════════════════════════════════════════════════════ */}
      {bulkModal&&(
        <ModalShell onClose={()=>setBulkModal(null)} maxWidth={600}>
          <ModalHeader
            title="Bulk Assign Fees"
            subtitle={
              selected.size > 0
                ? `Assign to ${selected.size} selected student${selected.size>1?"s":""} (unassigned only).`
                : `Assign a fee group to all unassigned students in ${bulkClass==="all"?"All Classes":CLASS_DATA.find(c=>c.id===bulkClass)?.name??bulkClass}.`
            }
            onClose={()=>setBulkModal(null)}
          />
          <div style={{padding:"14px 20px"}}>
            {selected.size > 0 && (
              <div style={{display:"flex",alignItems:"center",gap:8,background:"#EEF2FF",border:"1px solid #C7D2FE",borderRadius:8,padding:"9px 14px",marginBottom:14}}>
                <span style={{fontSize:12,fontWeight:600,color:"#4338CA"}}>
                  {selected.size} student{selected.size>1?"s":""} selected — only these will be assigned.
                </span>
                <button onClick={()=>setSelected(new Set())} style={{marginLeft:"auto",fontSize:11,color:"#6D4AFF",background:"none",border:"none",cursor:"pointer",fontWeight:600}}>Clear selection</button>
              </div>
            )}
            <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:14,marginBottom:16}}>
              <div>
                <div style={{fontSize:10,fontWeight:700,letterSpacing:"0.07em",color:"#A0A3B8",marginBottom:6}}>CLASS</div>
                <select value={bulkClass} onChange={e=>setBulkClass(e.target.value)} style={{width:"100%",height:36,border:"1px solid #E8E8EE",borderRadius:8,padding:"0 10px",fontSize:12.5,background:"#fff",cursor:"pointer"}}>
                  <option value="all">All Classes</option>
                  {CLASS_DATA.map(c=><option key={c.id} value={c.id}>{c.name.replace("Class ","")}</option>)}
                </select>
              </div>
              <div>
                <div style={{fontSize:10,fontWeight:700,letterSpacing:"0.07em",color:"#A0A3B8",marginBottom:6}}>FEE GROUP</div>
                <select value={bulkGroup} onChange={e=>setBulkGroup(e.target.value)} style={{width:"100%",height:36,border:"1px solid #E8E8EE",borderRadius:8,padding:"0 10px",fontSize:12.5,background:"#fff",cursor:"pointer"}}>
                  {groups.map(g=><option key={g.id} value={g.name}>{g.name}</option>)}
                </select>
              </div>
            </div>
            <p style={{margin:0,fontSize:12,color:"#5B5E72"}}>
              {selected.size > 0
                ? "Applies to the selected students only. Already-assigned students in the selection are skipped."
                : "Applies to unassigned rows only. A plan-history entry is created for each student assigned."}
            </p>
          </div>
          <ModalFooter>
            <button style={{...outlineBtn(),minWidth:90}} onClick={()=>setBulkModal(null)}>Cancel</button>
            <button style={{...primaryBtn(),minWidth:160}} onClick={confirmBulkAssign}>Assign to Unassigned</button>
          </ModalFooter>
        </ModalShell>
      )}

      {/* ═══════════════════════════════════════════════════════════════ */}
      {/* MODAL 5 — How Fee Assignment works (Info)                       */}
      {/* ═══════════════════════════════════════════════════════════════ */}
      {showInfoModal&&(
        <ModalShell onClose={()=>setShowInfoModal(false)} maxWidth={620}>
          <ModalHeader title="How Fee Assignment works" subtitle="A quick guide to assigning fees to students" onClose={()=>setShowInfoModal(false)}/>
          <div style={{padding:"14px 20px"}}>
            <div style={{display:"flex",flexDirection:"column",gap:8,marginBottom:16}}>
              {INFO_STEPS.map(step=>(
                <div key={step.n} style={{display:"flex",alignItems:"flex-start",gap:12,padding:"10px 14px",border:"1px solid #E8E8EE",borderRadius:9}}>
                  <div style={{width:26,height:26,borderRadius:"50%",background:"#6D4AFF",color:"#fff",display:"flex",alignItems:"center",justifyContent:"center",fontSize:12,fontWeight:700,flexShrink:0}}>{step.n}</div>
                  <div style={{paddingTop:2}}>
                    <span style={{fontSize:13,fontWeight:700,color:"#181B2A"}}>{step.title}</span>
                    <span style={{fontSize:13,color:"#5B5E72"}}> — {step.body}</span>
                  </div>
                </div>
              ))}
            </div>
            <div style={{padding:"12px 14px",background:"#FFFBEB",border:"1px solid #FDE68A",borderRadius:9}}>
              <span style={{fontSize:12.5,color:"#92400E",lineHeight:1.6}}>
                💡 <strong>Tip:</strong> For custom fee arrangements agreed with parents, use the <em>Enroll Student</em> tab (Step 11) to build a documented fee plan first, then assign here.
              </span>
            </div>
          </div>
          <ModalFooter>
            <button style={{...primaryBtn(),minWidth:90}} onClick={()=>setShowInfoModal(false)}>Got it</button>
          </ModalFooter>
        </ModalShell>
      )}

      {/* Toast */}
      {toast&&(
        <div style={{position:"fixed",bottom:24,right:24,background:"#1e293b",color:"#fff",padding:"12px 20px",borderRadius:10,fontSize:13.5,fontWeight:500,lineHeight:1.4,boxShadow:"0 8px 28px rgba(0,0,0,0.22)",zIndex:9999,maxWidth:420,animation:"toastUp 0.2s ease"}}>
          {toast}
        </div>
      )}
    </>
  );
}
