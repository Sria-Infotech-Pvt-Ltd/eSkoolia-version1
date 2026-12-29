/** Saving lists and files from the browser: one place, so every export opens the same way in a spreadsheet. */
import { apiRequestWithRefresh, apiRequestWithRefreshResponse } from "@/lib/api-auth";

export type CsvValue = string | number | null | undefined;
export interface CsvColumn<T> { header: string; value: (row: T) => CsvValue }

const PLAIN_NUMBER = /^[+-]?[\d\s().]+$/; // +91 98765 43210

/** Quoted where needed, and never read as a formula by the spreadsheet. */
export function csvCell(value: CsvValue): string {
  let text = String(value ?? "");
  if (/^\s*[=+\-@\t\r]/.test(text) && !PLAIN_NUMBER.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function csvText(lines: CsvValue[][]): string {
  return lines.map((line) => line.map(csvCell).join(",")).join("\r\n");
}

export function saveFile(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** The mark at the start tells Excel the file is UTF-8, so ₹ and Indian names open correctly. */
export function saveCsv(filename: string, lines: CsvValue[][]): void {
  saveFile(new Blob(["\ufeff" + csvText(lines)], { type: "text/csv;charset=utf-8" }), filename);
}

export function downloadCsv<T>(filename: string, columns: CsvColumn<T>[], rows: T[]): void {
  saveCsv(filename, [columns.map((c) => c.header), ...rows.map((row) => columns.map((c) => c.value(row)))]);
}

/** Saves a file the server makes. */
export async function downloadFrom(path: string, filename: string): Promise<void> {
  const response = await apiRequestWithRefreshResponse(path);
  if (!response.ok) throw new Error("The file could not be downloaded. Please try again.");
  saveFile(await response.blob(), filename);
}

type Page<T> = T[] | { results?: T[]; next?: string | null };

/** Every row behind a paged list, asked for with the list's own function. */
export async function allPages<T>(read: (page: number) => Promise<Page<T>>): Promise<T[]> {
  const rows: T[] = [];
  for (let page = 1; ; page += 1) {
    const data = await read(page);
    if (Array.isArray(data)) return data;
    const found = data.results ?? [];
    rows.push(...found);
    if (!data.next || found.length === 0) return rows;
  }
}

/** The same for a plain address with the list's filters in it. */
export function fetchAllRows<T>(path: string): Promise<T[]> {
  return allPages((page) => apiRequestWithRefresh<Page<T>>(`${path}${path.includes("?") ? "&" : "?"}page=${page}&page_size=100`));
}
