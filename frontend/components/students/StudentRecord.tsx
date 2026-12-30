"use client";

/** What the profile of a student shows: who they are, their place in school, the family, health; and the academic tab. */
import { useEffect, useState } from "react";
import { BookOpen, CalendarClock, ClipboardList, FileWarning, GraduationCap, HeartPulse, Hourglass, MapPin, School, User, UserCheck, Users } from "lucide-react";
import { HealthFlags, hasHealth } from "@/components/students/MedicalInfo";
import { ProCard, ProFact, ProFeature, ProRow, ProRows } from "@/components/common/ProfilePanel";
import { attendedPercent, currentYear, type AttendanceRow } from "@/components/shared/AttendanceHistory";
import { ageOf, timeSince } from "@/lib/profile-facts";
import { owesDocuments, type StudentState } from "@/lib/student-status";

export interface StudentFacts extends StudentState {
  id: number;
  admission_no: string;
  roll_no?: string;
  date_of_birth?: string | null;
  gender?: string;
  phone?: string;
  email?: string;
  photo?: string | null;
  address_line?: string;
  /** The role may not see where the student lives; the server left those answers empty. */
  private_hidden?: boolean;
  landmark?: string;
  city?: string;
  district?: string;
  state?: string;
  pincode?: string;
  admission_type?: string;
  previous_school_name?: string;
  blood_group?: string;
  religion?: string;
  nationality?: string;
  mother_tongue?: string;
  allergies?: string[];
  medical_conditions?: string[];
  current_medications?: string;
  emergency_contact_name?: string;
  emergency_contact_phone?: string;
  transport_route_title?: string | null;
  vehicle_no?: string | null;
  created_at?: string;
  guardians?: Array<{ id: number; full_name: string; relation: string; phone: string; email?: string; occupation?: string; is_primary?: boolean }>;
}

export interface StudentOverview {
  academic_year: string;
  house: string;
  subjects: Array<{ name: string; category: string; chosen: boolean }>;
  siblings: Array<{ id: number; name: string; admission_no: string; class_name: string; section_name: string }>;
  marks: Array<{ subject: string; exam_name: string; obtained: number; full_marks: number; absent: boolean }> | null;
}

const day = (iso?: string | null) => (iso ? iso.slice(0, 10).split("-").reverse().join("/") : "");
const capital = (v?: string) => (v ?? "").replace(/^./, (c) => c.toUpperCase());
const tel = (value?: string) => value && <a href={`tel:${value}`}>{value}</a>;

export function StudentRecord({ student: s, overview, className, guardian, loadAttendance }: {
  student: StudentFacts; overview: StudentOverview | null; className: string;
  /** Shown when no parent is linked. */
  guardian: string;
  /** Left out when the viewer may not see attendance. */
  loadAttendance?: (from: string, to: string) => Promise<AttendanceRow[]>;
}) {
  const [attended, setAttended] = useState<string>("…");
  useEffect(() => {
    if (!loadAttendance) return;
    let stale = false;
    loadAttendance(`${currentYear()}-06-01`, `${currentYear() + 1}-05-31`)
      .then((rows) => attendedPercent(rows, "student")).catch(() => -1)
      .then((percent) => { if (!stale) setAttended(percent < 0 ? "–" : `${percent}%`); });
    return () => { stale = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.id]);

  const health = { allergies: s.allergies ?? [], conditions: s.medical_conditions ?? [], medicines: s.current_medications ?? "" };
  const missing = owesDocuments(s) ? s.missing_documents ?? [] : [];
  const siblings = overview?.siblings ?? [];
  const address = [s.address_line, s.landmark, s.city, s.district, s.state, s.pincode].filter(Boolean).join(", ");

  return (
    <>
      <div className="pro-facts">
        <ProFact icon={School} value={className || "–"} label="Class" />
        {loadAttendance && <ProFact icon={UserCheck} value={attended} label="Attendance this year" />}
        <ProFact icon={BookOpen} value={overview?.subjects.length ?? "–"} label="Subjects" />
        <ProFact icon={Hourglass} value={timeSince(s.created_at) || "–"} label="On record" />
      </div>

      {missing.length > 0 && (
        <div style={{ marginBottom: 16 }}>
          <ProFeature icon={FileWarning} tone="warn" title="Papers still to hand in" sub="Ask the family for these" badge={missing.length}>
            <ProRows>{missing.map((d) => <ProRow key={d.type} label={d.label}>{d.due ? `Promised by ${day(d.due)}` : "No date given"}</ProRow>)}</ProRows>
          </ProFeature>
        </div>
      )}

      <div className="pro-grid">
        <ProCard title="Personal details" icon={User}>
          <ProRows>
            <ProRow label="Date of birth">{s.date_of_birth && <>{day(s.date_of_birth)}<small>{ageOf(s.date_of_birth)}</small></>}</ProRow>
            <ProRow label="Gender">{capital(s.gender)}</ProRow>
            <ProRow label="Blood group">{s.blood_group}</ProRow>
            <ProRow label="Religion">{s.private_hidden ? "Hidden for your role" : s.religion}</ProRow>
            <ProRow label="Nationality">{s.nationality}</ProRow>
            <ProRow label="Mother tongue">{s.mother_tongue}</ProRow>
          </ProRows>
        </ProCard>

        <ProCard title="School details" icon={GraduationCap}>
          <ProRows>
            <ProRow label="Admission no">{s.admission_no}</ProRow>
            <ProRow label="Roll no">{s.roll_no}</ProRow>
            <ProRow label="Academic year">{overview?.academic_year}</ProRow>
            <ProRow label="House">{overview?.house}</ProRow>
            <ProRow label="Admission type">{s.admission_type}</ProRow>
            <ProRow label="Previous school">{s.previous_school_name}</ProRow>
            <ProRow label="School transport">{[s.transport_route_title, s.vehicle_no].filter(Boolean).join(" · ")}</ProRow>
          </ProRows>
        </ProCard>

        <ProCard title="Parents & family" icon={Users} wide>
          <div className="pro-grid" style={{ margin: "10px 0 0", gap: 12 }}>
            {s.guardians?.length ? s.guardians.map((g) => (
              <ProFeature key={g.id} icon={User} title={g.full_name} sub={capital(g.relation) || "Guardian"} badge={g.is_primary ? "Main contact" : undefined}>
                <ProRows>
                  <ProRow label="Phone">{tel(g.phone)}</ProRow>
                  <ProRow label="Email">{g.email && <a href={`mailto:${g.email}`}>{g.email}</a>}</ProRow>
                  <ProRow label="Occupation">{g.occupation}</ProRow>
                </ProRows>
              </ProFeature>
            )) : <ProFeature icon={User} title={guardian && guardian !== "-" ? guardian : "No parent entered yet"} sub="Guardian" />}
            {siblings.length > 0 && (
              <ProFeature icon={Users} tone="quiet" title="Brothers & sisters in this school" badge={siblings.length}>
                <ProRows>{siblings.map((b) => <ProRow key={b.id} label={b.name}>{[b.class_name, b.section_name].filter(Boolean).join(" - ")}</ProRow>)}</ProRows>
              </ProFeature>
            )}
          </div>
        </ProCard>

        <ProCard title="Contact & address" icon={MapPin}>
          <ProRows>
            <ProRow label="Student phone">{tel(s.phone)}</ProRow>
            <ProRow label="Email">{s.email && <a href={`mailto:${s.email}`}>{s.email}</a>}</ProRow>
            <ProRow label="Address">{s.private_hidden ? "Hidden for your role" : address}</ProRow>
          </ProRows>
        </ProCard>

        <ProCard title="Emergency contact" icon={HeartPulse}>
          <ProRows>
            <ProRow label="Name">{s.emergency_contact_name}</ProRow>
            <ProRow label="Phone">{tel(s.emergency_contact_phone)}</ProRow>
            <ProRow label="Look out for">{hasHealth(health) ? <HealthFlags health={health} /> : "Nothing on record"}</ProRow>
          </ProRows>
        </ProCard>
      </div>
    </>
  );
}

export function StudentAcademics({ overview }: { overview: StudentOverview | null }) {
  return (
    <div className="pro-grid">
      <ProCard title="Subjects" icon={BookOpen}>
        {overview?.subjects.length
          ? <ProRows>{overview.subjects.map((s) => <ProRow key={s.name} label={s.name}>{s.category}</ProRow>)}</ProRows>
          : <p className="pro-note">No subjects are set for this class yet.</p>}
      </ProCard>
      <ProCard title="This year" icon={CalendarClock}>
        <ProRows>
          <ProRow label="Academic year">{overview?.academic_year}</ProRow>
          <ProRow label="House">{overview?.house}</ProRow>
        </ProRows>
      </ProCard>
      {overview?.marks && (
        <ProCard title="Exam marks" icon={ClipboardList} wide>
          {overview.marks.length
            ? <ProRows>{overview.marks.map((m, i) => <ProRow key={i} label={[m.exam_name || "Exam", m.subject].filter(Boolean).join(" · ")}>{m.absent ? "Absent" : `${m.obtained} / ${m.full_marks}`}</ProRow>)}</ProRows>
            : <p className="pro-note">No marks entered yet.</p>}
        </ProCard>
      )}
    </div>
  );
}
