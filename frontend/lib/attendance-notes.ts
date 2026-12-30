/**
 * A day's note is stored as one text: the reason first (for an absent or late mark, or a late arrival the
 * school approved), then any notes added later, joined with "|||". The server reads it the same way
 * (apps/attendance/reasons.py).
 */
const SEPARATOR = '|||';
export const APPROVED = 'School approved:';

export interface DayNote { id: string; text: string; created_at: string }

const partsOf = (stored?: string | null) => (stored ?? '').split(SEPARATOR).map((part) => part.trim()).filter(Boolean);

/** `needsReason`: the day is marked absent or late, so the first part is the reason. */
export function splitDayNote(stored: string | null | undefined, needsReason: boolean): { reason: string | null; notes: DayNote[] } {
  const parts = partsOf(stored);
  const hasReason = parts.length > 0 && (needsReason || parts[0].startsWith(APPROVED));
  const notes = (hasReason ? parts.slice(1) : parts).map((text, i) => ({ id: `n${i}`, text, created_at: '' }));
  return { reason: hasReason ? parts[0] : null, notes };
}

export function joinDayNote(reason: string | null | undefined, notes: { text: string }[]): string {
  return [reason, ...notes.map((note) => note.text)].flatMap((text) => partsOf(text)).join(SEPARATOR);
}

/** The fields of a student row that come from the stored note. */
export function studentNoteFields(stored: string | null | undefined, needsReason: boolean) {
  const { reason, notes } = splitDayNote(stored, needsReason);
  return { absent_reason: reason, notes, notes_count: notes.length };
}
