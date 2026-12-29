/** Suggested term dates for an academic year (Fees > Configuration > Term Settings). */
const DAY_MS = 86400000;
const DUE_AFTER_DAYS = 20;

export type DefaultTerm = { name: string; startDate: string; endDate: string; dueDate: string };

/**
 * Splits startDate..endDate (both inclusive, "YYYY-MM-DD") into `count` near-equal terms.
 * Works in whole UTC days, so terms neither overlap nor leave gaps, the first starts on
 * startDate and the last ends exactly on endDate. Due date: 20 days into the term, or
 * the term's last day when it is shorter than that.
 * Returns [] when the range is invalid or has fewer days than terms.
 */
export function splitIntoTerms(startDate: string, endDate: string, count: number): DefaultTerm[] {
  const first = Date.parse(`${startDate}T00:00:00Z`) / DAY_MS;
  const last = Date.parse(`${endDate}T00:00:00Z`) / DAY_MS;
  const totalDays = last - first + 1;
  if (!(count >= 1) || !(totalDays >= count)) return [];

  const iso = (day: number) => new Date(day * DAY_MS).toISOString().slice(0, 10);
  return Array.from({ length: count }, (_, i) => {
    const start = first + Math.floor((i * totalDays) / count);
    const end = first + Math.floor(((i + 1) * totalDays) / count) - 1;
    return {
      name: `Term ${i + 1}`,
      startDate: iso(start),
      endDate: iso(end),
      dueDate: iso(Math.min(start + DUE_AFTER_DAYS, end)),
    };
  });
}
