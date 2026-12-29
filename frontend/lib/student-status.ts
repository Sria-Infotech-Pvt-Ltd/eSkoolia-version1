/** One wording for a student's state, wherever it is shown. */
export interface StudentState {
  status?: string; is_active: boolean; is_disabled?: boolean; is_deleted?: boolean;
  missing_documents?: Array<{ type: string; label: string; due: string | null }>;
  /** Set when the student came in from a spreadsheet, which carries no files. */
  imported_at?: string | null; missing_photo?: boolean;
}

const LEFT: Record<string, string> = { passed_out: "Passed out", transferred: "Transferred", dropped: "Left" };

export const isArchived = (s: StudentState) => !!s.is_deleted || s.status === "deleted";
/** Passed out, transferred or left: no longer in a class. */
export const hasLeft = (s: StudentState) => !isArchived(s) && (!!s.is_disabled || (s.status ?? "") in LEFT);
export const owesDocuments = (s: StudentState) => !isArchived(s) && !hasLeft(s) && s.is_active && !!s.missing_documents?.length;
export const filesNeeded = (s: StudentState) => [...(s.missing_photo ? ["Photo"] : []), ...(s.missing_documents ?? []).map((d) => d.label)];
export const awaitsFiles = (s: StudentState) => !!s.imported_at && !isArchived(s) && !hasLeft(s) && s.is_active && filesNeeded(s).length > 0;

export function statusOf(s: StudentState): { label: string; className: string; title?: string } {
  if (isArchived(s)) return { label: "Archived", className: "status archived" };
  if (hasLeft(s)) return { label: LEFT[s.status ?? ""] ?? "Left", className: "status inactive" };
  if (!s.is_active) return { label: "Inactive", className: "status inactive" };
  if (owesDocuments(s)) {
    const day = (iso: string) => iso.split("-").reverse().join("/");
    return { label: "Docs pending", className: "status pending", title: `Missing: ${s.missing_documents!.map((d) => d.label + (d.due ? ` (promised by ${day(d.due)})` : "")).join(", ")}` };
  }
  return { label: "Active", className: "status active" };
}
