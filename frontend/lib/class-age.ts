/** Classes before Grade 1, by name. Checked first: "PP1" and "KG 2" are not Grades 1 and 2. */
const PRE_PRIMARY: [RegExp, [number, number]][] = [
  [/\b(u\.?k\.?g|upper k|pp ?-?2|k\.?g\.? ?-?2)/i, [4, 7]],
  [/\b(l\.?k\.?g|lower k|pp ?-?1|k\.?g\.? ?-?1)/i, [3, 6]],
  [/\b(nursery|pre-?nursery|play ?(group|school)|pre-?k)/i, [3, 5]],
];

/** Age limits per class; these and PRE_PRIMARY are the same as in StudentSerializer in backend/apps/students/serializers.py, which refuses anything outside them. */
const AGES: Record<number, [number, number]> = {
  1: [5, 7], 2: [6, 8], 3: [7, 9], 4: [8, 10], 5: [9, 11], 6: [10, 12],
  7: [11, 13], 8: [12, 14], 9: [13, 15], 10: [14, 16], 11: [15, 17], 12: [16, 18],
};

const yearsBetween = (from: Date, to: Date) => (to.getTime() - from.getTime()) / (365.25 * 24 * 60 * 60 * 1000);

/**
 * The expected age ("6-8") when a date of birth does not fit a class, or "" when it does.
 * The child fits when the age is right at the start of the school year or today.
 */
export function ageOutsideClass(dateOfBirth: string, className: string, yearStart?: string | null, today = new Date()): string {
  const limits = PRE_PRIMARY.find(([name]) => name.test(className))?.[1] ?? AGES[Number(className.match(/\d+/)?.[0])];
  const born = new Date(`${dateOfBirth}T00:00:00`);
  if (!limits || Number.isNaN(born.getTime())) return "";
  const start = yearStart ? new Date(`${yearStart}T00:00:00`) : today;
  const fits = [start, today].some((day) => {
    const age = yearsBetween(born, day);
    return age >= limits[0] && age <= limits[1];
  });
  return fits ? "" : `${limits[0]}-${limits[1]}`;
}
