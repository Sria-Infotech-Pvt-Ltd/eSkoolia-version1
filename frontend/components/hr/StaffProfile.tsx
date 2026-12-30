"use client";

/** One staff member's profile in tabs. Without `staffId` it shows the signed-in person's own; with `onClose` it opens as a side panel. */
import { useEffect, useState } from "react";
import Link from "next/link";
import { Pencil } from "lucide-react";
import { ConfirmationModal } from "@/components/common/ConfirmationModal";
import { Badge, ProfilePanel } from "@/components/common/ProfilePanel";
import { AttendanceHistory, type AttendanceRow } from "@/components/shared/AttendanceHistory";
import { apiRequestWithRefresh } from "@/lib/api-auth";
import { usePermissions } from "@/hooks/usePermissions";
import { StaffApprovers, type Approval } from "./StaffApprovers";
import { StaffDocuments, type PaperRequest, type StaffPaper } from "./StaffDocuments";
import { StaffRecord, className, type TaughtClass } from "./StaffRecord";
import { StaffSalary } from "./StaffSalary";
import { Card, cardStyle, displayDate, quiet, rowStyle, why } from "./staffProfileParts";

interface StaffProfile {
  id: number;
  full_name: string;
  staff_no: string;
  first_name: string;
  last_name: string;
  status: string;
  department_name: string | null;
  designation_name: string | null;
  staff_photo?: string | null;
}

interface StaffExtras {
  classes: TaughtClass[];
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

interface Props {
  staffId?: number;
  onClose?: () => void;
  /** The list behind the panel shows the status too. */
  onChanged?: () => void;
}

export function StaffProfile({ staffId, onClose, onChanged }: Props) {
  const [profile, setProfile] = useState<StaffProfile | null>(null);
  const [extras, setExtras] = useState<StaffExtras | null>(null);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<(typeof TABS)[number]>("Profile");
  const [asking, setAsking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState("");
  const more = `/api/v1/hr/staff/profile/${staffId ? `?staff=${staffId}` : "?"}`;

  const { can, me } = usePermissions();
  const reload = () => apiRequestWithRefresh<StaffExtras>(more).then(setExtras).catch(() => undefined);

  useEffect(() => {
    let stale = false;
    setProfile(null);
    setExtras(null);
    setError("");
    setProblem("");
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

  const label = "Staff profile";
  if (error || !profile || !extras) {
    const text = error || "Loading…";
    if (!onClose) return <div style={{ ...cardStyle, textAlign: "center", color: "var(--ink-3)" }}>{text}</div>;
    return <ProfilePanel label={label} name={label} tabs={[]} tab="Profile" onTab={setTab} onClose={onClose}><p className={`pro-note${error ? " pro-note--bad" : ""}`} role="status">{text}</p></ProfilePanel>;
  }

  const person = profile as unknown as Record<string, unknown>;
  const name = profile.full_name || `${profile.first_name} ${profile.last_name}`.trim();
  const active = profile.status === "active";
  const tabs = TABS.filter((t) => (t === "Attendance" ? extras.attendance : t === "Leave" ? extras.leave : true)).map((t) => [t, t] as const);

  const changeStatus = async () => {
    const status = active ? "inactive" : "active";
    setSaving(true);
    try {
      await apiRequestWithRefresh(`/api/v1/hr/staff/${profile.id}/set_status/`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status }) });
      setProfile({ ...profile, status });
      setProblem("");
      onChanged?.();
    } catch (e) {
      setProblem(why(e).text);
    } finally {
      setSaving(false);
      setAsking(false);
    }
  };

  const footer = onClose && (
    <>
      <button type="button" className="erp-btn" onClick={onClose}>Close</button>
      {problem && <span className="pro-note pro-note--bad" role="alert">{problem}</span>}
      {can("human_resource.staff.edit") && (
        <>
          <button type="button" className="erp-btn" disabled={saving} onClick={() => setAsking(true)}>{active ? "Deactivate" : "Activate"}</button>
          <Link href={`/hr/onboard?staff_id=${profile.id}`} className="erp-btn erp-btn--primary"><Pencil size={14} aria-hidden="true" /> Edit profile</Link>
        </>
      )}
    </>
  );

  return (
    <>
    <ProfilePanel
      label={label} name={name} photo={profile.staff_photo} tabs={tabs} tab={tab} onTab={setTab} onClose={onClose} footer={footer}
      badge={profile.status && <Badge tone={active ? "ok" : "bad"}>{profile.status}</Badge>}
      sub={[profile.staff_no, profile.designation_name, profile.department_name].filter(Boolean).join(" · ")}
    >
      {tab === "Profile" && <StaffRecord person={person} work={extras} />}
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
        <div className="pro-grid">
          <Card title="Classes and subjects" empty={!extras.classes.length && "No class or subject is assigned yet."}>
            {extras.classes.map((c) => (
              <div key={`${c.class_id}-${c.section_id}`} style={rowStyle}>
                <span>
                  <strong>{className(c)}</strong>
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
        </div>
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
        <div className="pro-grid">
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
        </div>
      )}
    </ProfilePanel>
      <ConfirmationModal
        isOpen={asking}
        title={active ? "Deactivate this staff member?" : "Activate this staff member?"}
        message={active ? `${name} will be marked inactive.` : `${name} will be marked active again.`}
        details={active ? "The record is kept, and you can activate it again at any time." : undefined}
        confirmLabel={active ? "Deactivate" : "Activate"}
        variant={active ? "danger" : "primary"}
        isConfirming={saving}
        onConfirm={() => void changeStatus()}
        onCancel={() => { if (!saving) setAsking(false); }}
      />
    </>
  );
}
