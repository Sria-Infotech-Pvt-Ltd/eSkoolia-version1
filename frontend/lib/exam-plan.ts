/** Working on a whole exam's setup in the page: every change is made for many classes at once, or for one. */

export interface PlanPart { name: string; marks: string }
export interface PlanSubject { subject_id: number; parts: PlanPart[] }
export interface PlanBlock { class_id: number; section_ids: number[]; subjects: PlanSubject[] }
/** A class, or a few of its sections that are marked alike. `sits` is the tick in front of it. */
export interface PlanDraft extends PlanBlock { key: string; sits: boolean }

export interface ExamPlan {
  exam: { id: number; title: string };
  token: string;
  classes: { id: number; name: string; sections: { id: number; name: string; students: number }[]; studied: number[] }[];
  subjects: { id: number; name: string }[];
  saved: PlanBlock[];
  suggested: (PlanBlock & { sits: boolean })[];
  source: { id: number; title: string } | null;
  sources: { id: number; title: string; year: string }[];
  /** The board of the academic year, and how each board usually marks. */
  board: string;
  boards: { key: string; name: string; patterns: PlanPart[][] }[];
  has_marks: boolean;
}

/** What the exam has, else the suggestion. Classes that do not sit it stay in the list, filled in but without a tick. */
export function draftsOf(plan: ExamPlan): PlanDraft[] {
  const saved = new Set(plan.saved.map((one) => one.class_id));
  const blocks = plan.saved.length
    ? [...plan.saved.map((one) => ({ ...one, sits: true })), ...plan.suggested.filter((one) => !saved.has(one.class_id)).map((one) => ({ ...one, sits: false }))]
    : plan.suggested;
  const order = new Map(plan.classes.map((one, index) => [one.id, index]));
  return blocks
    .map((one, index) => ({ ...one, key: `${one.class_id}-${index}` }))
    .sort((a, b) => (order.get(a.class_id) ?? 0) - (order.get(b.class_id) ?? 0));
}

const filled = (parts: PlanPart[]) => parts.filter((part) => part.marks.trim() !== "");
export const totalOf = (parts: PlanPart[]) => filled(parts).reduce((sum, part) => sum + (Number(part.marks) || 0), 0);
export const wordsOf = (parts: PlanPart[]) => filled(parts).map((part) => `${part.name} ${part.marks}`).join(" + ") || "No marks yet";

/** "Written 80 + Oral 20" when every subject is alike, else in how many ways they differ. */
export function marksInWords(draft: PlanDraft): string {
  const ways = new Set(draft.subjects.map((one) => wordsOf(one.parts)));
  return ways.size === 0 ? "No subjects" : ways.size === 1 ? [...ways][0] : `${ways.size} different ways`;
}

/** The ways of marking in use, most used first, then the usual ones of the board. */
export function patternsOf(drafts: PlanDraft[], usualOnes: PlanPart[][]): PlanPart[][] {
  const seen = new Map<string, { parts: PlanPart[]; count: number }>();
  for (const parts of drafts.flatMap((one) => one.subjects.map((subject) => filled(subject.parts)))) {
    if (!parts.length) continue;
    const known = seen.get(wordsOf(parts));
    if (known) known.count += 1; else seen.set(wordsOf(parts), { parts, count: 1 });
  }
  const used = [...seen.values()].sort((a, b) => b.count - a.count).map((one) => one.parts);
  return [...used, ...usualOnes.filter((parts) => !seen.has(wordsOf(parts)))].slice(0, 6);
}

/** `scope`: the classes to change. Empty means every class that sits the exam. */
export const inScope = (draft: PlanDraft, scope: number[]) => draft.sits && (!scope.length || scope.includes(draft.class_id));

export function markAll(drafts: PlanDraft[], scope: number[], subjectId: number | null, parts: PlanPart[]): PlanDraft[] {
  return drafts.map((draft) => !inScope(draft, scope) ? draft : {
    ...draft, subjects: draft.subjects.map((one) => subjectId === null || one.subject_id === subjectId ? { ...one, parts: parts.map((part) => ({ ...part })) } : one),
  });
}

const usual = (draft: PlanDraft) => (draft.subjects[0]?.parts ?? [{ name: "Written", marks: "" }]).map((part) => ({ ...part }));

export function withSubject(draft: PlanDraft, subjectId: number, on: boolean): PlanDraft {
  const has = draft.subjects.some((one) => one.subject_id === subjectId);
  if (has === on) return draft;
  return { ...draft, subjects: on ? [...draft.subjects, { subject_id: subjectId, parts: usual(draft) }] : draft.subjects.filter((one) => one.subject_id !== subjectId) };
}

export const subjectForAll = (drafts: PlanDraft[], scope: number[], subjectId: number, on: boolean) =>
  drafts.map((draft) => (inScope(draft, scope) ? withSubject(draft, subjectId, on) : draft));

/** In how many of the chosen classes a subject is examined. */
export function reachOf(drafts: PlanDraft[], scope: number[], subjectId: number) {
  const chosen = drafts.filter((one) => inScope(one, scope));
  return { on: chosen.filter((one) => one.subjects.some((subject) => subject.subject_id === subjectId)).length, of: chosen.length };
}

/** A section belongs to one row only: ticking it here takes it out of the class's other rows. */
export function toggleSection(drafts: PlanDraft[], key: string, sectionId: number): PlanDraft[] {
  const target = drafts.find((one) => one.key === key);
  if (!target) return drafts;
  const on = !target.section_ids.includes(sectionId);
  return drafts.map((draft) => {
    if (draft.key === key) return { ...draft, section_ids: on ? [...draft.section_ids, sectionId] : draft.section_ids.filter((id) => id !== sectionId) };
    return on && draft.class_id === target.class_id ? { ...draft, section_ids: draft.section_ids.filter((id) => id !== sectionId) } : draft;
  });
}

// ── The marks table of one class: subjects down, parts across ────────────────

export const columnsOf = (draft: PlanDraft) => [...new Set(draft.subjects.flatMap((one) => one.parts.map((part) => part.name)))];

export function setCell(draft: PlanDraft, subjectId: number, column: string, marks: string): PlanDraft {
  return {
    ...draft, subjects: draft.subjects.map((one) => {
      if (one.subject_id !== subjectId) return one;
      const has = one.parts.some((part) => part.name === column);
      return { ...one, parts: has ? one.parts.map((part) => (part.name === column ? { ...part, marks } : part)) : [...one.parts, { name: column, marks }] };
    }),
  };
}

export const addColumn = (draft: PlanDraft): PlanDraft => {
  const names = columnsOf(draft);
  let name = "New part";
  for (let n = 2; names.includes(name); n += 1) name = `New part ${n}`;
  return { ...draft, subjects: draft.subjects.map((one) => ({ ...one, parts: [...one.parts, { name, marks: "" }] })) };
};
export const dropColumn = (draft: PlanDraft, column: string): PlanDraft =>
  ({ ...draft, subjects: draft.subjects.map((one) => ({ ...one, parts: one.parts.filter((part) => part.name !== column) })) });
export function renameColumn(draft: PlanDraft, column: string, name: string): PlanDraft {
  const next = name.trim();
  if (!next || columnsOf(draft).some((one) => one !== column && one.toLowerCase() === next.toLowerCase())) return draft;
  return { ...draft, subjects: draft.subjects.map((one) => ({ ...one, parts: one.parts.map((part) => (part.name === column ? { ...part, name: next } : part)) })) };
}

/** The first thing that still has to be filled in, with the row it is in. */
export function firstGap(drafts: PlanDraft[], plan: ExamPlan): { key: string; text: string } | null {
  const chosen = drafts.filter((one) => one.sits);
  if (!chosen.length) return { key: "", text: "Tick at least one class." };
  for (const draft of chosen) {
    const name = plan.classes.find((one) => one.id === draft.class_id)?.name ?? "";
    // The rest of a split class may be empty: its sections moved to the other row.
    if (!draft.section_ids.length && !chosen.some((one) => one !== draft && one.class_id === draft.class_id && one.section_ids.length)) return { key: draft.key, text: `Pick a section for ${name}, or take its tick away.` };
    if (!draft.section_ids.length) continue;
    if (!draft.subjects.length) return { key: draft.key, text: `Pick a subject for ${name}, or take its tick away.` };
    const empty = draft.subjects.find((one) => !totalOf(one.parts));
    if (empty) return { key: draft.key, text: `${plan.subjects.find((one) => one.id === empty.subject_id)?.name}, ${name}: say what it is marked out of.` };
  }
  return null;
}

export const toSend = (drafts: PlanDraft[]): PlanBlock[] => drafts.filter((one) => one.sits && one.section_ids.length).map((one) => ({
  class_id: one.class_id, section_ids: one.section_ids,
  subjects: one.subjects.map((subject) => ({ subject_id: subject.subject_id, parts: filled(subject.parts) })),
}));
