type Query = Record<string, string | string[] | undefined>;

/** Address of one tab of a page. Keeps the rest of an old link's query, so bookmarks still open the same thing. */
export function tabHref(path: string, tab: string, query: Query = {}): string {
  const params = new URLSearchParams({ tab });
  for (const [key, value] of Object.entries(query)) {
    if (key === "tab" || value === undefined) continue;
    [value].flat().forEach((one) => params.append(key, one));
  }
  return `${path}?${params}`;
}
