/**
 * Where a class stands in school life, whatever the school calls it. The index is the server's
 * `numeric_order`; ages, streams, levels and promotion follow it, so names are the school's own.
 */
export const CLASS_POSITIONS = [
  "Before Nursery", "Nursery", "LKG", "UKG", ...Array.from({ length: 12 }, (_, i) => `Grade ${i + 1}`),
];

type Named = { name: string; numeric_order?: number | null };

/** The usual name for the place this class has. */
export const placeOf = (item: Named): string => CLASS_POSITIONS[item.numeric_order ?? -1] ?? "";

/** The school's own name, when it differs from the usual one. */
export const ownNameOf = (item: Named): string => (item.name === placeOf(item) ? "" : item.name);

/** What the server needs: the school's own name, or the usual one, and the place. */
export function classPayload(place: string, ownName: string): { name: string; numeric_order: number } {
  return { name: ownName.trim().replace(/\s+/g, " ") || place, numeric_order: CLASS_POSITIONS.indexOf(place) };
}

export function classNameProblem(place: string, ownName: string): string {
  if (!place) return "Choose the class.";
  if (place === CLASS_POSITIONS[0] && !ownName.trim()) return "Type the name your school uses, such as Playgroup.";
  return "";
}
