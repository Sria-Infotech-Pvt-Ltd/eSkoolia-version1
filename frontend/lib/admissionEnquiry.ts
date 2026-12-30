import { apiRequestWithRefresh } from "@/lib/api-auth";
import type { ApiInquiry, DrawerForm } from "@/types/admissions";

const JSON_HEADERS = { "Content-Type": "application/json" };

/**
 * Answers of the full form that have no column of their own. They are kept as one
 * "Label: value | Label: value" line under the parent's message, the format the server
 * and earlier enquiries use (backend: _INQUIRY_DETAIL_SEGMENT).
 */
const DETAILS = [
  ["child_name", "Child"], ["child_dob", "DOB"], ["child_gender", "Gender"], ["parent_occupation", "Occupation"],
  ["previous_school", "Prev School"], ["reason_for_change", "Reason"], ["budget_range", "Budget"],
  ["preferred_contact_time", "Contact Time"], ["sibling_count", "Siblings"], ["specific_requirements", "Requirements"],
  ["relationship", "Relationship"], ["alternate_phone", "Alt Phone"], ["home_area", "Area"],
  ["has_sibling_enrolled", "Sibling Enrolled"], ["referred_by", "Referred By"],
  ["preferred_visit_date", "Visit Date"], ["preferred_visit_time", "Visit Time"],
] as const satisfies ReadonlyArray<readonly [keyof DrawerForm, string]>;

type DetailKey = (typeof DETAILS)[number][0] | "sibling_name";
export type EnquiryDetails = Partial<Record<DetailKey, string>>;

const keyOf = new Map<string, DetailKey>(DETAILS.map(([key, label]) => [label.toLowerCase(), key]));

function readDetail(segment: string): [DetailKey, string] | null {
  const colon = segment.indexOf(":");
  const key = colon > 0 ? keyOf.get(segment.slice(0, colon).trim().toLowerCase()) : undefined;
  return key ? [key, segment.slice(colon + 1).trim()] : null;
}

/** The parent's own message and the form answers. Of repeated answers the newest, the last one, counts. */
export function splitDescription(description: string | null | undefined): { message: string; details: EnquiryDetails } {
  const message: string[] = [];
  const details: EnquiryDetails = {};
  for (const line of (description ?? "").split("\n")) {
    const found = line.split("|").filter((part) => part.trim()).map(readDetail);
    if (found.length === 0 || found.includes(null)) { message.push(line); continue; }
    for (const [key, value] of found as [DetailKey, string][]) details[key] = value;
  }
  const sibling = details.has_sibling_enrolled;
  if (sibling && /^yes\b/i.test(sibling)) {
    details.has_sibling_enrolled = "yes";
    details.sibling_name = sibling.replace(/^yes\b\s*-?\s*/i, "");
  } else if (sibling) {
    details.has_sibling_enrolled = sibling.toLowerCase();
  }
  return { message: message.join("\n").trim(), details };
}

export function joinDescription(form: DrawerForm): string {
  const line = DETAILS.flatMap(([key, label]) => {
    // A line break or "|" inside an answer would end it when the enquiry is opened again.
    let value = form[key].replace(/\s*[\n|]+\s*/g, ", ").trim();
    if (key === "sibling_count" && value === "0") value = "";
    if (key === "has_sibling_enrolled") {
      value = value === "yes" ? ["Yes", form.sibling_name.trim()].filter(Boolean).join(" - ") : "";
    }
    return value ? [`${label}: ${value}`] : [];
  }).join(" | ");
  return [form.description.trim(), line].filter(Boolean).join("\n");
}

/** Form answers as label and value, for reading. */
export function detailRows(details: EnquiryDetails): { label: string; value: string }[] {
  return DETAILS.flatMap(([key, label]) => {
    const value = key === "has_sibling_enrolled" && details.sibling_name ? `Yes, ${details.sibling_name}` : details[key];
    return value ? [{ label, value }] : [];
  });
}

/** "5" is Grade 5, but "Grade 5", "LKG" or "Class V" already say it. */
export function gradeLabel(name: string | null | undefined, fallback: string): string {
  const text = (name ?? "").trim();
  if (!text) return fallback;
  return /^\d/.test(text) ? `Grade ${text}` : text;
}

/** The Enroll Student form, filled in from this enquiry. Saving the student marks the enquiry as converted. */
export const convertPath = (id: number) => `/students/add?enquiry=${id}`;
/** Permission to enrol a student, and so to convert an enquiry. */
export const CONVERT_PERMISSION = "student_info.add_student.view";

/**
 * An enquiry as the answers of an admission form (see `toEnrolmentAnswers`), so both fill the
 * Enroll Student form the same way. When a child of this enquiry is already a student, only the
 * family's details are given: the child's belong to the one who joined.
 */
export function enrolmentRead(inquiry: ApiInquiry): Record<string, string> {
  const { details } = splitDescription(inquiry.description);
  const read: Record<string, string | undefined> = {
    guardianName: inquiry.full_name, guardianRelation: details.relationship, guardianPhone: inquiry.phone,
    guardianEmail: inquiry.email, guardianOccupation: details.parent_occupation,
    phone: inquiry.phone, addressLine: inquiry.address || details.home_area,
  };
  if (!inquiry.students?.length) {
    const child = (inquiry.child_name || details.child_name || "").trim().split(/\s+/);
    Object.assign(read, {
      firstName: child.length > 1 ? child.slice(0, -1).join(" ") : child[0], lastName: child.length > 1 ? child[child.length - 1] : "",
      dateOfBirth: details.child_dob, gender: details.child_gender, classApplied: inquiry.class_name_resolved, previousSchool: details.previous_school,
    });
  }
  return Object.fromEntries(Object.entries(read).filter((entry): entry is [string, string] => !!entry[1]?.trim()));
}

/** What the server said, so nobody has to guess why a save failed. */
export function errorText(error: unknown, fallback: string): string {
  return error instanceof Error && error.message && error.message !== "401" ? error.message : fallback;
}

/** The server's messages per field, or an empty object. */
export function fieldErrors(error: unknown): Record<string, string> {
  const details = (error as { details?: { field_errors?: Record<string, unknown> } } | null)?.details;
  return Object.fromEntries(
    Object.entries(details?.field_errors ?? {}).map(([field, value]) => [field, String(Array.isArray(value) ? value[0] : value)]),
  );
}

export function saveEnquiry(payload: Record<string, unknown>, id?: number | null) {
  return apiRequestWithRefresh<{ data: ApiInquiry }>(`/api/v1/admissions/inquiries/${id ? `${id}/` : ""}`, {
    method: id ? "PATCH" : "POST", headers: JSON_HEADERS, body: JSON.stringify(payload),
  }).then((response) => response.data);
}

export const moveStage = (id: number, status: string) =>
  saveEnquiry({ status, active_status: status === "enrolled" || status === "declined" ? 2 : 1 }, id);

/** Saves a contact or a note: history, follow-up, stage, next date and the figures in Analytics in one step. */
export function logContact(id: number, entry: { outcome?: string; channel?: string; note?: string; next_follow_up_date?: string | null }) {
  return apiRequestWithRefresh<{ data: ApiInquiry }>(`/api/v1/admissions/inquiries/${id}/log-contact/`, {
    method: "POST", headers: JSON_HEADERS, body: JSON.stringify(entry),
  }).then((response) => response.data);
}

type BulkJob = { status: string; processed: number; failed: number; error_detail?: { error: string }[] };

/** Runs one action on many enquiries on the server and waits for its result. */
export async function runBulk(action: string, ids: number[], payload: Record<string, unknown>) {
  const { job_id } = await apiRequestWithRefresh<{ job_id: number }>("/api/v1/admissions/bulk/", {
    method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ action, lead_ids: ids, payload }),
  });
  for (let attempt = 0; attempt < 120; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, attempt < 5 ? 300 : 1000));
    const { data } = await apiRequestWithRefresh<{ data: BulkJob }>(`/api/v1/admissions/bulk/${job_id}/`);
    if (data.status === "done" || data.status === "failed") {
      return { done: data.processed, failed: data.failed, reason: data.error_detail?.[0]?.error ?? "" };
    }
  }
  throw new Error("This is taking longer than usual. Refresh the page in a minute to see the result.");
}
