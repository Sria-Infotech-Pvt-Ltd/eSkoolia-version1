"use client";

/** One staff member's profile in tabs, like the student profile. Without `staffId` it shows the signed-in person's own. */
import { useEffect, useState } from "react";
import { AttendanceHistory, type AttendanceRow } from "@/components/shared/AttendanceHistory";
import { AuthImage } from "@/components/shared/AuthImage";
import { apiRequestWithRefresh } from "@/lib/api-auth";
import { usePermissions } from "@/hooks/usePermissions";
import { StaffApprovers, type Approval } from "./StaffApprovers";
import { StaffDocuments, type PaperRequest, type StaffPaper } from "./StaffDocuments";
import { StaffRecord } from "./StaffRecord";
import { StaffSalary } from "./StaffSalary";
import { Card, cardStyle, displayDate, quiet, rowStyle } from "./staffProfileParts";

interface StaffProfile {
  id: number;
  full_name: string;
  staff_no: string;
  first_name: string;
  last_name: string;
  email: string;
  phone: string;
  emergency_mobile: string;
  gender: string;
  date_of_birth: string | null;
  marital_status: string;
  blood_group: string;
  nationality: string;
  status: string;
  department_name: string | null;
  designation_name: string | null;
  role_name: string | null;
  contract_type: string;
  join_date: string | null;
  qualification: string;
  /** Onboarding saves qualifications as rows in custom_field (flattened onto the response). */
  qualifications?: unknown;
  employment_type?: string | null;
  employment_type_other?: string | null;
  experience: string;
  current_address: string;
  permanent_address: string;
  city: string;
  state: string;
  current_pin?: string | null;
  permanent_pin?: string | null;
  epf_no: string;
  bank_account_name: string;
  bank_account_no: string;
  bank_name: string;
  bank_branch: string;
  basic_salary: string | number;
  staff_photo?: string | null;
  reporting_manager_name?: string | null;
  classes_subjects?: string;
}

interface StaffExtras {
  classes: Array<{ class_id: number; section_id: number | null; class_name: string; section_name: string; is_class_teacher: boolean; subjects: string[]; student_count: number }>;
  timetable: Array<{ day: string; periods: Array<{ from: string; to: string; subject: string; class_name: string; section_name: string; room: string }> }>;
  /** null: this person may not see it */
  attendance: AttendanceRow[] | null;
  leave: {
    balances: Array<{ leave_type_id: number; leave_type_name: string; available_days: number | null; total_days: number | null; used_days: number | null }>;
    requests: Array<{ id: number; leave_type: string; from_date: string; to_date: string; half_day: string; status: string; reason: string }>;
  } | null;
  documents: StaffPaper[];
  document_requests: PaperRequest[];
  approval: Approval;
}

const LEAVE_TONE: Record<string, string> = { approved: "var(--ok)", rejected: "var(--danger)", pending: "var(--warn)" };

const TABS = ["Profile", "Salary", "Documents", "Approvers", "Classes", "Attendance", "Leave"] as const;

export function StaffProfile({ staffId }: { staffId?: number }) {
  const [profile, setProfile] = useState<StaffProfile | null>(null);
  const [extras, setExtras] = useState<StaffExtras | null>(null);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<(typeof TABS)[number]>("Profile");
  const more = `/api/v1/hr/staff/profile/${staffId ? `?staff=${staffId}` : "?"}`;

  const { can, me } = usePermissions();
  const reload = () => apiRequestWithRefresh<StaffExtras>(more).then(setExtras).catch(() => undefined);

  useEffect(() => {
    let stale = false;
    setProfile(null);
    setExtras(null);
    setError("");
    setTab("Profile");
    Promise.all([
      apiRequestWithRefresh<StaffProfile>(`/api/v1/hr/staff/${staffId ?? "me"}/`),
      apiRequestWithRefresh<StaffExtras>(more),
    ])
      .then(([person, rest]) => { if (!stale) { setProfile(person); setExtras(rest); } })
      .catch((e: { status?: number }) => {
        if (!stale) setError(!staffId && e?.status === 404 ? "No staff profile is linked to your account yet." : "Could not load this profile. Please try again.");
      });
    return () => { stale = true; };
  }, [staffId, more]);

  if (error) return <div style={{ ...cardStyle, textAlign: "center", color: "var(--ink-3)" }}>{error}</div>;
  if (!profile || !extras) return <div style={{ ...cardStyle, textAlign: "center", color: "var(--ink-3)" }}>Loading…</div>;

  const person = profile as unknown as Record<string, unknown>;
  const name = profile.full_name || `${profile.first_name} ${profile.last_name}`.trim();
  const badge: React.CSSProperties = { width: 52, height: 52, borderRadius: "50%", objectFit: "cover", flexShrink: 0 };
  const letters = (
    <span style={{ ...badge, background: "var(--pu-soft, #EEEAFF)", color: "var(--pu-deep, #4F35CC)", display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 700, fontSize: 16 }}>
      {name.split(/\s+/).map((p) => p[0]).slice(0, 2).join("").toUpperCase()}
    </span>
  );
  const tabs = TABS.filter((t) => (t === "Attendance" ? extras.attendance : t === "Leave" ? extras.leave : true));

  return (
    <div>
      <div style={{ ...cardStyle, display: "flex", alignItems: "center", gap: 14 }}>
        {profile.staff_photo ? <AuthImage src={profile.staff_photo} alt={name} style={badge} fallback={letters} /> : letters}
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 16, fontWeight: 700, color: "var(--ink-1)" }}>{name}</div>
          <div style={{ fontSize: 12.5, color: "var(--ink-3)" }}>
            {[profile.staff_no, profile.designation_name, profile.department_name, profile.status].filter(Boolean).join(" · ")}
          </div>
        </div>
      </div>

      <div role="tablist" style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 14 }}>
        {tabs.map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={tab === t}
            onClick={() => setTab(t)}
            style={{
              padding: "7px 14px", borderRadius: 9, fontSize: 12.5, fontWeight: 600, cursor: "pointer",
              border: `1px solid ${tab === t ? "var(--pu, #6D4AFF)" : "var(--bd-2)"}`,
              background: tab === t ? "var(--pu-soft, #EEEAFF)" : "var(--bg-1)",
              color: tab === t ? "var(--pu-deep, #4F35CC)" : "var(--ink-2)",
            }}
          >
            {t}
          </button>
        ))}
      </div>

      {tab === "Profile" && <StaffRecord person={person} />}
      {tab === "Salary" && <StaffSalary person={person} />}
      {tab === "Documents" && (
        <StaffDocuments documents={extras.documents} requests={extras.document_requests} own={!staffId} mayDecide={can("human_resource.staff.edit")} onDone={() => void reload()} />
      )}
      {tab === "Approvers" && (
        <StaffApprovers
          staffId={profile.id} approval={extras.approval} own={!staffId} isTeacher={me?.portal_type === "teacher"}
          mayChoose={!!staffId && can("human_resource.approval_chain.edit")} onSaved={(approval) => setExtras({ ...extras, approval })}
        />
      )}

      {tab === "Classes" && (
        <>
          <Card title="Classes and subjects" empty={!extras.classes.length && "No class or subject is assigned yet."}>
            {extras.classes.map((c) => (
              <div key={`${c.class_id}-${c.section_id}`} style={rowStyle}>
                <span>
                  <strong>{[c.class_name, c.section_name].filter(Boolean).join(" - ")}</strong>
                  <span style={{ ...quiet, display: "block" }}>{[c.is_class_teacher && "Class teacher", ...c.subjects].filter(Boolean).join(", ")}</span>
                </span>
                <span style={quiet}>{c.student_count} student{c.student_count === 1 ? "" : "s"}</span>
              </div>
            ))}
          </Card>
          <Card title="Week timetable" empty={!extras.timetable.length && "No periods in the timetable yet."}>
            {extras.timetable.map((d) => (
              <div key={d.day} style={{ marginBottom: 10 }}>
                <div style={{ ...quiet, fontWeight: 700 }}>{d.day}</div>
                {d.periods.map((p) => (
                  <div key={p.from} style={rowStyle}>
                    <span>{p.from} – {p.to}</span>
                    <span><strong>{p.subject || "Class"}</strong> · {[p.class_name, p.section_name].filter(Boolean).join(" - ")}{p.room ? ` · ${p.room}` : ""}</span>
                  </div>
                ))}
              </div>
            ))}
          </Card>
        </>
      )}

      {tab === "Attendance" && (
        <div style={cardStyle}>
          <AttendanceHistory
            key={profile.id}
            who="staff"
            load={async (from, to) => (await apiRequestWithRefresh<StaffExtras>(`${more}&only=attendance&date_from=${from}&date_to=${to}`)).attendance ?? []}
          />
        </div>
      )}

      {tab === "Leave" && extras.leave && (
        <>
          <Card title="Leave balance this year" empty={!extras.leave.balances.length && "No leave types are set up yet."}>
            {extras.leave.balances.map((b) => (
              <div key={b.leave_type_id} style={rowStyle}>
                <span>{b.leave_type_name}</span>
                <span>{b.available_days === null ? <span style={quiet}>Not set</span> : <><strong>{b.available_days}</strong> left of {b.total_days} · {b.used_days} used</>}</span>
              </div>
            ))}
          </Card>
          <Card title="Latest leave requests" empty={!extras.leave.requests.length && "No leave requested yet."}>
            {extras.leave.requests.map((r) => (
              <div key={r.id} style={rowStyle}>
                <span>
                  <strong>{r.leave_type}</strong>
                  <span style={{ ...quiet, display: "block" }}>
                    {displayDate(r.from_date)}{r.to_date !== r.from_date ? ` to ${displayDate(r.to_date)}` : ""}{r.half_day ? " (half day)" : ""}{r.reason ? ` · ${r.reason}` : ""}
                  </span>
                </span>
                <span style={{ color: LEAVE_TONE[r.status], fontWeight: 600, textTransform: "capitalize" }}>{r.status}</span>
              </div>
            ))}
          </Card>
        </>
      )}
    </div>
  );
}
