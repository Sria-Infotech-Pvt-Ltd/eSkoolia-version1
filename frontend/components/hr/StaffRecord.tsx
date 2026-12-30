"use client";

/** Everything entered when this person joined: identity, family, papers, experience, health. */
import { Briefcase, GraduationCap, HeartPulse, IdCard, Phone, User, Users } from "lucide-react";
import { employmentType } from "@/lib/staff-pay";
import { Card, Field, Section, displayDate, quiet, rowStyle } from "./staffProfileParts";

type Row = Record<string, unknown>;

export function StaffRecord({ person }: { person: Row }) {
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

  return (
    <>
      {Boolean(person.private_hidden) && (
        <Card title="Some details are hidden">
          <p style={quiet}>Addresses, identity numbers, bank and pay details are not shown to your role. An admin can allow them on Roles &amp; Permissions.</p>
        </Card>
      )}
      <Section icon={User} title="Personal Info">
        <Field label="First Name" value={person.first_name} />
        <Field label="Last Name" value={person.last_name} />
        <Field label="Gender" value={person.gender} />
        <Field label="Date of Birth" value={displayDate(person.date_of_birth)} />
        <Field label="Marital Status" value={person.marital_status} />
        <Field label="Blood Group" value={person.blood_group} />
        <Field label="Nationality" value={person.nationality} />
        <Field label="Mother Tongue" value={get("mother_tongue")} />
        <Field label="Religion" value={get("religion")} />
      </Section>

      <Section icon={Phone} title="Contact & Address">
        <Field label="Email" value={person.email} />
        <Field label="Personal Email" value={get("personal_email")} />
        <Field label="Phone" value={person.phone} />
        <Field label="Other Mobile" value={get("alternate_mobile")} />
        <Field label="WhatsApp" value={get("whatsapp")} />
        <Field label="Current Address" value={address("current_address", "current")} />
        <Field label="PIN Code (Current Address)" value={get("current_pin") ?? "Not available"} />
        <Field label="Permanent Address" value={address("permanent_address", "permanent")} />
        <Field label="PIN Code (Permanent Address)" value={get("permanent_pin") ?? "Not available"} />
      </Section>

      <Section icon={Briefcase} title="Role & Joining">
        <Field label="Role" value={person.role_name} />
        <Field label="Department" value={person.department_name} />
        <Field label="Designation" value={person.designation_name} />
        <Field label="Reports To" value={person.reporting_manager_name} />
        <Field label="Employment Type" value={employmentType(person)} />
        <Field label="Joining Date" value={displayDate(person.join_date)} />
        <Field label="Probation" value={probation} />
        <Field label="Probation Ends" value={displayDate(get("probation_end_date"))} />
      </Section>

      <Section icon={Users} title="Family & Emergency">
        <Field label="Father's Name" value={get("fathers_name")} />
        <Field label="Mother's Name" value={get("mothers_name")} />
        <Field label="Spouse / Parent" value={get("spouse_parent_name")} />
        <Field label="Children" value={get("num_children")} />
        {emergency.length
          ? emergency.map((c, i) => <Field key={i} label={`Emergency Contact ${i + 1}`} value={join(c.name, c.relation, c.mobile, c.alt_mobile)} />)
          : <Field label="Emergency Contact" value={join(get("emergency_name"), get("emergency_relation"), get("emergency_phone", "emergency_mobile"))} />}
        {nominees.map((n, i) => <Field key={`n${i}`} label={`Nominee ${i + 1}`} value={join(n.name, n.relation, n.share ? `${n.share}%` : "")} />)}
      </Section>

      <Section icon={IdCard} title="Identity Numbers">
        <Field label="Aadhaar" value={get("nin", "aadhaar", "aadhaar_no")} />
        <Field label="PAN" value={get("pan", "pan_no")} />
        <Field label="Passport" value={get("passport_no", "passport_number")} />
        <Field label="Driving Licence" value={get("driving_licence", "driving_license")} />
        <Field label="UAN" value={get("uan")} />
        <Field label="EPF No." value={get("epf_no")} />
        <Field label="ESI No." value={get("esi_no")} />
      </Section>

      <Section icon={GraduationCap} title="Teaching Qualifications">
        <Field label="Qualification" value={get("qualification", "qualifications_summary")} />
        <Field label="Experience" value={get("experience")} />
        <Field label="B.Ed Registration No." value={get("bed_reg_no")} />
        <Field label="CTET / TET Score" value={get("ctet_score")} />
        <Field label="Subjects Qualified" value={get("subjects_qualified")} />
      </Section>

      {degrees.length > 0 && (
        <Card title="Degrees">
          {degrees.map((d, i) => (
            <div key={i} style={rowStyle}><strong>{join(d.degree, d.spec)}</strong><span style={quiet}>{join(d.university, d.year, d.pct ? `${d.pct}%` : "")}</span></div>
          ))}
        </Card>
      )}
      {jobs.length > 0 && (
        <Card title="Previous Employment">
          {jobs.map((j, i) => (
            <div key={i} style={rowStyle}><strong>{join(j.employer, j.designation)}</strong><span style={quiet}>{join(displayDate(j.from) || j.from, displayDate(j.to) || j.to, j.experience)}</span></div>
          ))}
        </Card>
      )}

      <Section icon={HeartPulse} title="Medical & Fitness">
        <Field label="Certificate No." value={get("med_cert_no")} />
        <Field label="Examined On" value={displayDate(get("med_exam_date"))} />
        <Field label="Valid Till" value={displayDate(get("cert_valid_till"))} />
        <Field label="Disability" value={get("disability_status")} />
        <Field label="Medical Conditions" value={get("medical_conditions")} />
        <Field label="Help Needed at Work" value={get("workplace_accommodations")} />
      </Section>
    </>
  );
}
