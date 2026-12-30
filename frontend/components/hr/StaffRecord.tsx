"use client";

/** The first tab of a staff profile: the work at school in short, then everything entered when this person joined. */
import {
  Award, BookOpen, Briefcase, CalendarClock, GraduationCap, HeartPulse, History, Hourglass, IdCard, Phone, Plane, School, User, UserCheck, Users,
} from "lucide-react";
import { Badge, ProCard, ProChips, ProFact, ProFeature, ProHidden, ProRow, ProRows } from "@/components/common/ProfilePanel";
import { attendedPercent, type AttendanceRow } from "@/components/shared/AttendanceHistory";
import { ageOf, timeSince } from "@/lib/profile-facts";
import { employmentType } from "@/lib/staff-pay";
import { displayDate } from "./staffProfileParts";

export interface TaughtClass { class_id: number; section_id: number | null; class_name: string; section_name: string; is_class_teacher: boolean; subjects: string[]; student_count: number }
/** What the school knows about this person's work. `attendance` and `leave` are null when the viewer may not see them. */
export interface StaffWork {
  classes: TaughtClass[];
  timetable: Array<{ periods: unknown[] }>;
  attendance: AttendanceRow[] | null;
  leave: { balances: Array<{ available_days: number | null }> } | null;
}

export const className = (c: { class_name: string; section_name: string }) => [c.class_name, c.section_name].filter(Boolean).join(" - ");
const text = (v: unknown) => String(v ?? "").trim();
const capital = (v: unknown) => text(v).replace(/^./, (c) => c.toUpperCase());

type Row = Record<string, unknown>;

export function StaffRecord({ person, work }: { person: Row; work: StaffWork }) {
  const custom = (person.custom_field ?? {}) as Row;
  const get = (...keys: string[]) => keys.map((k) => person[k] ?? custom[k]).find((v) => v !== undefined && v !== null && String(v).trim() !== "") as string | undefined;
  const list = (key: string, filled: string): Row[] => {
    let rows: unknown = get(key);
    if (typeof rows === "string") {
      try { rows = JSON.parse(rows); } catch { rows = []; }
    }
    return Array.isArray(rows) ? rows.filter((r) => String(r?.[filled] ?? "").trim()) : [];
  };
  const join = (...parts: unknown[]) => parts.map((p) => String(p ?? "").trim()).filter(Boolean).join(" · ");
  const address = (line1: string, kind: "current" | "permanent") => join(
    get(line1), get(`${kind}_address_line2`), get(`${kind}_city`, ...(kind === "current" ? ["city"] : [])), get(`${kind}_state`, ...(kind === "current" ? ["state"] : [])),
    get(`${kind}_country`));

  const emergency = list("emergency_contacts", "name");
  const nominees = list("nominees", "name");
  const degrees = list("qualifications", "degree");
  const jobs = list("previous_employment", "employer");
  const probation = get("probation_value") ? `${get("probation_value")} ${get("probation_unit") ?? ""}` : "";

  const subjects = Array.from(new Set(work.classes.flatMap((c) => c.subjects)));
  const classTeacherOf = work.classes.filter((c) => c.is_class_teacher).map(className);
  const periods = work.timetable.reduce((n, d) => n + d.periods.length, 0);
  const attended = work.attendance ? attendedPercent(work.attendance, "staff") : -1;
  const leaveSet = (work.leave?.balances ?? []).filter((b) => b.available_days !== null);
  const leaveLeft = leaveSet.length ? leaveSet.reduce((n, b) => n + b.available_days!, 0) : "–";
  const age = ageOf(person.date_of_birth as string | null);
  const worked = timeSince(person.join_date as string | null);
  const status = String(person.status ?? "");
  const tel = (value?: string) => value && <a href={`tel:${value}`}>{value}</a>;
  const mail = (value: unknown) => (value ? <a href={`mailto:${String(value)}`}>{String(value)}</a> : "");

  return (
    <>
      {Boolean(person.private_hidden) && <ProHidden />}
      <div className="pro-facts">
        {work.classes.length > 0 && <ProFact icon={School} value={work.classes.length} label={work.classes.length === 1 ? "Class" : "Classes"} />}
        {periods > 0 && <ProFact icon={CalendarClock} value={periods} label="Periods a week" />}
        {work.attendance && <ProFact icon={UserCheck} value={attended < 0 ? "–" : `${attended}%`} label="Attendance, last 12 months" />}
        {work.leave && <ProFact icon={Plane} value={leaveLeft} label="Leave days left" />}
        <ProFact icon={Hourglass} value={worked || "–"} label="With the school" />
      </div>

      <div className="pro-grid">
        <ProCard title="Personal details" icon={User}>
          <ProRows>
            <ProRow label="First name">{text(person.first_name)}</ProRow>
            <ProRow label="Last name">{text(person.last_name)}</ProRow>
            <ProRow label="Date of birth">{person.date_of_birth ? <>{displayDate(person.date_of_birth)}{age && <small>{age}</small>}</> : ""}</ProRow>
            <ProRow label="Gender">{capital(person.gender)}</ProRow>
            <ProRow label="Blood group">{text(person.blood_group)}</ProRow>
            <ProRow label="Marital status">{capital(person.marital_status)}</ProRow>
            <ProRow label="Nationality">{get("nationality")}</ProRow>
            <ProRow label="Mother tongue">{get("mother_tongue")}</ProRow>
            <ProRow label="Religion">{get("religion")}</ProRow>
          </ProRows>
        </ProCard>

        <ProCard title="Role & joining" icon={Briefcase}>
          <ProRows>
            <ProRow label="Staff number">{text(person.staff_no)}</ProRow>
            <ProRow label="Designation">{text(person.designation_name)}</ProRow>
            <ProRow label="Department">{text(person.department_name)}</ProRow>
            <ProRow label="Role in the app">{text(person.role_name)}</ProRow>
            <ProRow label="Reports to">{text(person.reporting_manager_name)}</ProRow>
            <ProRow label="Employment type">{employmentType(person)}</ProRow>
            <ProRow label="Joining date">{displayDate(person.join_date)}</ProRow>
            <ProRow label="Probation">{[probation, get("probation_end_date") && `ends ${displayDate(get("probation_end_date"))}`].filter(Boolean).join(" · ")}</ProRow>
            <ProRow label="Status">{status && <Badge tone={status === "active" ? "ok" : "bad"}>{status}</Badge>}</ProRow>
          </ProRows>
        </ProCard>

        <ProCard title="Teaching & qualifications" icon={GraduationCap} wide>
          <div className="pro-grid" style={{ margin: "10px 0 0", gap: 12 }}>
            {work.classes.length > 0 && (
              <>
                <ProFeature icon={School} title="Class teacher of" sub="The section this person looks after" badge={classTeacherOf.length}>
                  {classTeacherOf.length ? <ProChips items={classTeacherOf} /> : <p className="pro-note">Not a class teacher</p>}
                </ProFeature>
                <ProFeature icon={BookOpen} title="Subjects taught" sub={`In ${work.classes.length} ${work.classes.length === 1 ? "class" : "classes"}`} badge={subjects.length}>
                  {subjects.length ? <ProChips items={subjects} /> : <p className="pro-note">No subject is assigned yet</p>}
                </ProFeature>
              </>
            )}
            <ProFeature icon={Award} tone="quiet" title="Qualifications" sub={get("qualification", "qualifications_summary")} badge={degrees.length}>
              <ProRows>
                {degrees.map((d, i) => <ProRow key={i} label={join(d.degree, d.spec)}>{join(d.university, d.year, d.pct ? `${d.pct}%` : "")}</ProRow>)}
                <ProRow label="B.Ed registration no.">{get("bed_reg_no")}</ProRow>
                <ProRow label="CTET / TET score">{get("ctet_score")}</ProRow>
                <ProRow label="Subjects qualified">{get("subjects_qualified")}</ProRow>
              </ProRows>
            </ProFeature>
            <ProFeature icon={History} tone="quiet" title="Earlier work" sub={get("experience") && `Experience: ${get("experience")}`} badge={jobs.length}>
              {jobs.length ? (
                <ProRows>{jobs.map((j, i) => <ProRow key={i} label={join(j.employer, j.designation)}>{join([displayDate(j.from) || j.from, displayDate(j.to) || j.to].filter(Boolean).join(" to "), j.experience)}</ProRow>)}</ProRows>
              ) : <p className="pro-note">No earlier employer was entered</p>}
            </ProFeature>
          </div>
        </ProCard>

        <ProCard title="Contact & address" icon={Phone}>
          <ProRows>
            <ProRow label="Phone">{tel(text(person.phone))}</ProRow>
            <ProRow label="Other mobile">{tel(get("alternate_mobile"))}</ProRow>
            <ProRow label="WhatsApp">{get("whatsapp")}</ProRow>
            <ProRow label="Email">{mail(person.email)}</ProRow>
            <ProRow label="Personal email">{mail(get("personal_email"))}</ProRow>
            <ProRow label="Current address">{address("current_address", "current")}</ProRow>
            <ProRow label="PIN Code (Current Address)">{get("current_pin") ?? "Not available"}</ProRow>
            <ProRow label="Permanent address">{address("permanent_address", "permanent")}</ProRow>
            <ProRow label="PIN Code (Permanent Address)">{get("permanent_pin") ?? "Not available"}</ProRow>
          </ProRows>
        </ProCard>

        <ProCard title="Family & emergency" icon={Users}>
          <ProRows>
            <ProRow label="Father">{get("fathers_name")}</ProRow>
            <ProRow label="Mother">{get("mothers_name")}</ProRow>
            <ProRow label="Spouse / parent">{get("spouse_parent_name")}</ProRow>
            <ProRow label="Children">{get("num_children")}</ProRow>
            {emergency.length
              ? emergency.map((c, i) => <ProRow key={i} label={`Emergency contact ${i + 1}`}>{join(c.name, c.relation, c.mobile, c.alt_mobile)}</ProRow>)
              : <ProRow label="Emergency contact">{join(get("emergency_name"), get("emergency_relation"), get("emergency_phone", "emergency_mobile"))}</ProRow>}
            {nominees.map((n, i) => <ProRow key={`n${i}`} label={`Nominee ${i + 1}`}>{join(n.name, n.relation, n.share ? `${n.share}%` : "")}</ProRow>)}
          </ProRows>
        </ProCard>

        <ProCard title="Identity numbers" icon={IdCard}>
          <ProRows>
            <ProRow label="Aadhaar">{get("nin", "aadhaar", "aadhaar_no")}</ProRow>
            <ProRow label="PAN">{get("pan", "pan_no")}</ProRow>
            <ProRow label="Passport">{get("passport_no", "passport_number")}</ProRow>
            <ProRow label="Driving licence">{get("driving_licence", "driving_license")}</ProRow>
            <ProRow label="UAN">{get("uan")}</ProRow>
            <ProRow label="EPF no.">{get("epf_no")}</ProRow>
            <ProRow label="ESI no.">{get("esi_no")}</ProRow>
          </ProRows>
        </ProCard>

        <ProCard title="Medical & fitness" icon={HeartPulse}>
          <ProRows>
            <ProRow label="Certificate no.">{get("med_cert_no")}</ProRow>
            <ProRow label="Examined on">{displayDate(get("med_exam_date"))}</ProRow>
            <ProRow label="Valid till">{displayDate(get("cert_valid_till"))}</ProRow>
            <ProRow label="Disability">{get("disability_status")}</ProRow>
            <ProRow label="Medical conditions">{get("medical_conditions")}</ProRow>
            <ProRow label="Help needed at work">{get("workplace_accommodations")}</ProRow>
          </ProRows>
        </ProCard>
      </div>
    </>
  );
}
