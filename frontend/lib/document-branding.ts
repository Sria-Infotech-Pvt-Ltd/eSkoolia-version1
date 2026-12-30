import { apiRequestWithRefresh, apiRequestWithRefreshResponse } from "@/lib/api-auth";

/**
 * What every printed page and PDF takes from Settings > Document Branding.
 * Load it with `loadPrintBranding` (or the `useDocumentBranding` hook), then
 * place it with `drawPdfHeader` in a jsPDF document or `headerHtml` in a print
 * window. Never write a school name or address into a document by hand.
 */
export type DeclarationType =
  | "student_verification"
  | "staff_onboarding"
  | "payslip"
  | "fee_receipt"
  | "transfer_certificate"
  | "admission";

export interface PrintBranding {
  /** data: URL PNG of the school's header, or null when it could not be loaded. */
  headerImageDataUrl: string | null;
  school: { name: string; address: string; phone: string; email: string };
  academicYear: string;
  declarations: Partial<Record<DeclarationType, string>>;
}

export const EMPTY_PRINT_BRANDING: PrintBranding = {
  headerImageDataUrl: null,
  school: { name: "", address: "", phone: "", email: "" },
  academicYear: "",
  declarations: {},
};

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

export async function fetchDocumentHeaderImageDataUrl(): Promise<string | null> {
  try {
    const res = await apiRequestWithRefreshResponse("/api/v1/settings/document-branding/header-image/");
    return res.ok ? await blobToDataUrl(await res.blob()) : null;
  } catch {
    return null;
  }
}

/** Never throws: a part that cannot be loaded is left empty, so the document still prints. */
export async function loadPrintBranding(): Promise<PrintBranding> {
  const [headerImageDataUrl, info] = await Promise.all([
    fetchDocumentHeaderImageDataUrl(),
    apiRequestWithRefresh<{
      school: PrintBranding["school"];
      academic_year: string;
      declarations: PrintBranding["declarations"];
    }>("/api/v1/settings/document-branding/print-info/").catch(() => null),
  ]);
  return {
    headerImageDataUrl,
    school: { ...EMPTY_PRINT_BRANDING.school, ...info?.school },
    academicYear: info?.academic_year ?? "",
    declarations: info?.declarations ?? {},
  };
}

/** Natural pixel size of a data: URL image. */
export function getImageNaturalSize(dataUrl: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
    img.onerror = reject;
    img.src = dataUrl;
  });
}

/** Largest size with the image's own proportions that fits the box. */
export function fitWithin(natural: { width: number; height: number }, maxWidth: number, maxHeight: number) {
  const scale = Math.min(maxWidth / natural.width, maxHeight / natural.height);
  return { width: natural.width * scale, height: natural.height * scale };
}

/** The parts of a jsPDF document the header needs. */
interface PdfDoc {
  addImage(data: string, format: string, x: number, y: number, w: number, h: number, alias?: string, compression?: "FAST"): unknown;
  setFont(name: string, style?: string): unknown;
  setFontSize(size: number): unknown;
  setTextColor(r: number, g: number, b: number): unknown;
  text(text: string | string[], x: number, y: number, options?: { align?: "center"; maxWidth?: number }): unknown;
  internal: { scaleFactor: number };
}

/**
 * Draws the school header centred in the given box, never stretched, and
 * returns the y just below it. All measures are in the document's own unit.
 * Without a header image it writes the school's name and address instead.
 */
export async function drawPdfHeader(
  doc: PdfDoc,
  branding: Pick<PrintBranding, "headerImageDataUrl" | "school">,
  box: { x: number; y: number; width: number; maxHeight: number },
): Promise<number> {
  if (branding.headerImageDataUrl) {
    try {
      const natural = await getImageNaturalSize(branding.headerImageDataUrl);
      const size = fitWithin(natural, box.width, box.maxHeight);
      doc.addImage(
        branding.headerImageDataUrl, "PNG",
        box.x + (box.width - size.width) / 2, box.y, size.width, size.height,
        "school-header", // one copy of the image, however many pages repeat it
        "FAST", // unpacked, a header picture alone can make the file too big to email
      );
      return box.y + size.height;
    } catch {
      // Fall through to plain text.
    }
  }
  const line = 16 / doc.internal.scaleFactor;
  const center = box.x + box.width / 2;
  doc.setTextColor(24, 27, 42);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(15);
  doc.text(branding.school.name || "School", center, box.y + line, { align: "center", maxWidth: box.width });
  if (!branding.school.address) return box.y + line * 1.4;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.text(branding.school.address, center, box.y + line * 1.8, { align: "center", maxWidth: box.width });
  return box.y + line * 2.2;
}

export function escapeHtml(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** The school header for a print window, with inline styles so any page can use it. */
export function headerHtml(
  branding: Pick<PrintBranding, "headerImageDataUrl" | "school">,
  maxHeight = "46mm",
): string {
  if (branding.headerImageDataUrl) {
    return `<img src="${branding.headerImageDataUrl}" alt="School header" style="display:block;width:100%;max-height:${maxHeight};object-fit:contain;object-position:center;margin:0 0 12px" />`;
  }
  const { name, address } = branding.school;
  return `<div style="text-align:center;margin:0 0 12px"><div style="font-size:20px;font-weight:700">${escapeHtml(name || "School")}</div><div style="font-size:11px;color:#4b5563">${escapeHtml(address)}</div></div>`;
}

/** Fills {studentName} and {staffName} wherever they appear in a declaration. */
export function fillNames(text: string, names: { studentName?: string; staffName?: string }): string {
  return text.replace(/\{\s*(studentName|staffName)\s*\}/gi, (_match, key: string) =>
    (/^student/i.test(key) ? names.studentName?.trim() || "the student" : names.staffName?.trim() || "the undersigned"));
}

/** The school's own wording for a document, or nothing when none is set. */
export function declarationHtml(
  branding: Pick<PrintBranding, "declarations">,
  type: DeclarationType,
  names: { studentName?: string; staffName?: string } = {},
): string {
  const text = fillNames(branding.declarations[type]?.trim() ?? "", names);
  if (!text) return "";
  return `<p style="margin:16px 0 0;padding:10px 12px;border:1px solid #e5e7eb;border-radius:6px;font-size:11px;line-height:1.6;color:#374151;white-space:pre-line">${escapeHtml(text)}</p>`;
}

/**
 * Opens the page in its own window and prints it once its pictures have
 * loaded. Returns false when the browser blocked the window. Pass `win` when it
 * had to be opened earlier, straight from the click, because of slow work since.
 */
export function openPrintWindow(html: string, win: Window | null = window.open("", "_blank", "width=960,height=800")): boolean {
  if (!win) return false;
  win.document.open();
  win.document.write(html);
  win.document.close();
  const pending = Array.from(win.document.images).filter((img) => !img.complete);
  void Promise.all(
    pending.map((img) => new Promise((resolve) => { img.onload = resolve; img.onerror = resolve; })),
  ).then(() => {
    win.focus();
    win.print();
  });
  return true;
}

/** Prints one part of the screen, with the page's own styles, under the school header. */
export async function printElement(
  element: HTMLElement,
  title: string,
  { landscape = false }: { landscape?: boolean } = {},
): Promise<boolean> {
  const win = window.open("", "_blank", "width=1100,height=800");
  if (!win) return false;
  const branding = await loadPrintBranding();
  const styles = Array.from(document.querySelectorAll('style, link[rel="stylesheet"]')).map((n) => n.outerHTML).join("\n");
  const clone = element.cloneNode(true) as HTMLElement;
  clone.querySelectorAll(".no-print").forEach((n) => n.remove());
  // A linked stylesheet given as "/_next/..." needs the site's address in a blank window.
  return openPrintWindow(`<!DOCTYPE html><html><head><meta charset="utf-8" /><base href="${window.location.origin}/" />
<title>${escapeHtml(title)}</title>${styles}
<style>@page{size:A4 ${landscape ? "landscape" : "portrait"};margin:10mm}
html,body{background:#fff!important;margin:0;padding:0;height:auto!important;overflow:visible!important}
*{print-color-adjust:exact;-webkit-print-color-adjust:exact}
.print-area,.print-area *{overflow:visible!important;max-height:none!important;box-shadow:none!important}
.print-area table{width:100%!important;min-width:0!important}
.print-area th,.print-area td{min-width:0!important;position:static!important}
.print-area tr{break-inside:avoid}
</style></head><body>${headerHtml(branding)}<h2 style="margin:0 0 10px;font-size:16px;text-align:center">${escapeHtml(title)}</h2>
<div class="print-area">${clone.outerHTML}</div></body></html>`, win);
}
