/** Reads what is written in a filled form, a scan, a photo or an Aadhaar card, one or several files at a time. Runs in the browser only. */
import { parseFormDate, readAdmissionForm, type PageText } from "@/lib/admission-form";
import { FORM, type Box, type PlacedField } from "@/lib/admission-form-layout";
import { answerOf, collectAnswers, readFormFields, type BoxRead } from "@/lib/admission-form-reader";
import { readAadhaarQr, type AadhaarPerson } from "@/lib/aadhaar-qr";
import { cutOut, editDistance, fitPage, inkOf, inkShare, onlyWriting, type FittedPage, type Grey, type Word } from "@/lib/form-geometry";
import { decodeQr } from "@/lib/qr-decode";

// ─── field definitions ────────────────────────────────────────────────────────
export interface FieldDef {
  key: string;
  label: string;
  required: boolean;
  hint?: string;
  type?: string;
  /**
   * Read only from the school's own form saved as PDF. Guessing these from a
   * photo's loose text would put wrong medical or identity details on a child.
   */
  formOnly?: boolean;
  /** At least one of the fields with the same words here has to be given. */
  oneOf?: string;
  /** Extra OCR label synonyms to search for besides `label` (e.g. lastName → "SURNAME"). */
  aliases?: string[];
  /**
   * Shape the extracted value must match for a strict field — phone/pincode/aadhaar
   * numbers and emails. findAfterLabel grabs "whatever text sits near the matched
   * label", which on a real ID document (as opposed to a neatly labeled admission
   * form) is often instructional boilerplate that happens to contain the word
   * "mobile"/"phone"/etc (e.g. an Aadhaar letter's "please keep your mobile number
   * and email ID updated" notice). Without this, that boilerplate — or a real
   * value with boilerplate glued onto it by messy OCR line-breaks — got stored
   * verbatim. With it, only a substring actually matching the expected shape is
   * kept; anything else is left blank rather than filled with garbage.
   */
  extractAs?: "phone" | "pincode" | "aadhaar" | "email" | "date";
  /** What an Aadhaar QR code calls this field, when it differs from `key`. */
  aadhaarKey?: keyof AadhaarPerson;
}

export type FieldGroup = { section: string; fields: FieldDef[] };

// ─── typed errors for precise user-facing messages ───────────────────────────
export class ScanError extends Error {
  constructor(
    public readonly code:
      | "file_type"
      | "file_size"
      | "pdf_corrupt"
      | "pdf_protected"
      | "pdf_empty"
      | "pdf_render"
      | "image_open"
      | "ocr_engine"
      | "qr_unknown"
      | "no_text",
    message: string
  ) {
    super(message);
    this.name = "ScanError";
  }
}

// Extracts only the substring of `candidate` that actually matches the
// field's expected shape, discarding the rest — see FieldDef.extractAs.
// Returns "" (never the raw garbage) when nothing matching is found, so a
// strict field is left blank for the admin to fill in rather than populated
// with whatever boilerplate text sat near the matched label.
export const sanitizeExtracted = (candidate: string, extractAs: FieldDef["extractAs"]): string => {
  if (!extractAs) return candidate;
  switch (extractAs) {
    case "phone": {
      // "+91 98765 43210", "0 98765-43210": the country code is not part of the number.
      const whole = candidate.replace(/\D/g, "").match(/^(?:91|0)?([6-9]\d{9})$/);
      return whole ? whole[1] : candidate.match(/[6-9]\d{9}/)?.[0] ?? "";
    }
    case "pincode": {
      const m = candidate.replace(/(\d{3})\s(\d{3})\b/, "$1$2").match(/\d{6}/);
      return m ? m[0] : "";
    }
    case "aadhaar": {
      const m = candidate.replace(/\s+/g, "").match(/\d{12}/);
      return m ? m[0] : "";
    }
    case "email": {
      const m = candidate.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
      return m ? m[0] : "";
    }
    case "date": {
      const iso = parseFormDate(candidate);
      return iso ? iso.split("-").reverse().join(" / ") : "";
    }
    default:
      return candidate;
  }
};

// ─── field extraction from text ──────────────────────────────────────────────
// Search terms for each field are derived from its `label` (uppercased) plus any
// `aliases` — this is what lets the same extractor serve any fieldGroups list.
export function extractFieldsFromText(text: string, fieldGroups: FieldGroup[]): Record<string, string> {
  const lines = text.split("\n").map(l => l.trim()).filter(Boolean);

  const findAfterLabel = (label: string): string => {
    // The label at the start of a line is the box itself; elsewhere it is often
    // a sentence that mentions it ("For Date of Birth use DD / MM / YYYY").
    const upper = lines.map(l => l.toUpperCase());
    const starts = upper.findIndex(l => l.startsWith(label.toUpperCase()));
    const idx = starts >= 0 ? starts : upper.findIndex(l => l.includes(label.toUpperCase()));
    if (idx < 0) return "";

    // Prefer an inline "Label: Value" match on the label's own line — this is
    // unambiguous, whereas blindly grabbing the next line (below) can swallow
    // a *different* field's "Label: Value" line whole (e.g. "First Name: Test"
    // followed by "Last Name: Sharma" was filling First Name with "Last Name:
    // Sharma" because the next-line fallback ran first and had no way to tell
    // that line belonged to another field).
    const inline = lines[idx].match(/[:=]\s*(.+)$/);
    if (inline && inline[1].trim().length > 0) return inline[1].trim();

    if (idx + 1 < lines.length) {
      const nextLine = lines[idx + 1];
      const val = nextLine.replace(/^[-:_\s]+/, "").trim();
      // Guard against the next line being itself another field's "Label: value"
      // line (short leading word(s) then a colon) rather than this field's value.
      const looksLikeAnotherLabel = /^[A-Za-z][A-Za-z\s/]{1,30}[:=]/.test(nextLine);
      if (val && !looksLikeAnotherLabel && !val.toUpperCase().includes("SECTION") && !val.toUpperCase().includes("STUDENT"))
        return val;
    }
    return "";
  };

  const pick = (...labels: string[]) => {
    for (const lbl of labels) { const v = findAfterLabel(lbl); if (v) return v; }
    return "";
  };

  const raw: Record<string, string> = {};
  for (const group of fieldGroups) {
    for (const f of group.fields) {
      if (f.formOnly) continue;
      const candidate = pick(f.label.toUpperCase(), ...(f.aliases ?? []));
      raw[f.key] = sanitizeExtracted(candidate, f.extractAs);
    }
  }

  Object.keys(raw).forEach(k => { if (!raw[k]) delete raw[k]; });
  return raw;
}

// ─── OCR extraction ───────────────────────────────────────────────────────────
/** An Aadhaar card's details under this form's own field names. */
export function fromAadhaar(person: AadhaarPerson, fieldGroups: FieldGroup[]): Record<string, string> {
  const found: Record<string, string> = {};
  for (const f of fieldGroups.flatMap((group) => group.fields)) {
    const value = person[f.aadhaarKey ?? (f.key as keyof AadhaarPerson)];
    if (value) found[f.key] = sanitizeExtracted(value, f.extractAs);
  }
  return found;
}

/** How the answers were found: typed in the PDF, read from handwriting or print, or an Aadhaar QR code. */
export type ScanMode = "typed" | "read" | "qr";

export interface ScanResult {
  mode: ScanMode;
  fields: Record<string, string>;
  /** Read from handwriting or print with little certainty, or marked twice. */
  unsure: string[];
  /** A picture of what stands in the box, to compare the answer with. */
  pictures: Record<string, string>;
  /** Papers the parent ticked, by document type. */
  papers: string[];
  /** Pages of the school's own form that were not among the files, counted from 1. Null when it is another document. */
  missingPages: number[] | null;
  /** The first page, to look at. */
  preview: string;
}

interface Page { canvas: HTMLCanvasElement; lines: Word[][] | null; text: PageText[] }

const LONGEST = 2600; // pixels; enough for small print, small enough for a phone's memory
const MOST_PAGES = 8;

function drawing(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width);
  canvas.height = Math.round(height);
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new ScanError("pdf_render", "Canvas 2D context unavailable");
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  return [canvas, context];
}

async function openPhoto(file: File): Promise<Page> {
  let picture: ImageBitmap;
  try {
    picture = await createImageBitmap(file); // turned upright as the phone says
  } catch {
    throw new ScanError("image_open", "The picture could not be opened");
  }
  const scale = Math.min(1, LONGEST / Math.max(picture.width, picture.height));
  const [canvas, context] = drawing(picture.width * scale, picture.height * scale);
  context.drawImage(picture, 0, 0, canvas.width, canvas.height);
  picture.close();
  return { canvas, lines: null, text: [] };
}

async function openPdf(file: File, values: Map<string, string>): Promise<Page[]> {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = `https://unpkg.com/pdfjs-dist@${pdfjs.version}/build/pdf.worker.min.mjs`;
  const opening = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  let pdf: Awaited<typeof opening.promise>;
  try {
    pdf = await opening.promise;
  } catch (error) {
    if (error instanceof Error && /password/i.test(error.message)) throw new ScanError("pdf_protected", "PDF is password protected");
    throw new ScanError("pdf_corrupt", "Could not open PDF");
  }
  try {
    if (pdf.numPages === 0) throw new ScanError("pdf_empty", "PDF has 0 pages");
    const pages: Page[] = [];
    for (let number = 1; number <= Math.min(pdf.numPages, MOST_PAGES); number++) {
      const page = await pdf.getPage(number);
      for (const note of await page.getAnnotations()) {
        if (note.subtype === "Widget" && note.fieldName) values.set(note.fieldName, String(Array.isArray(note.fieldValue) ? note.fieldValue[0] ?? "" : note.fieldValue ?? ""));
      }
      const natural = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: Math.min(4, 2200 / Math.max(natural.width, natural.height)) });
      const [canvas, context] = drawing(viewport.width, viewport.height);
      await page.render({ canvasContext: context, viewport, canvas }).promise;
      const items = (await page.getTextContent()).items.flatMap((item) => ("str" in item && item.str.trim() ? [item] : []));
      const lines = items.map((item) => {
        // Each piece of text as words standing in the picture.
        const [x, y] = viewport.convertToViewportPoint(item.transform[4], item.transform[5]) as [number, number];
        const width = item.width * viewport.scale, tall = Math.hypot(item.transform[2], item.transform[3]) * viewport.scale * 0.718;
        const each = width / Math.max(1, item.str.length);
        return [...item.str.matchAll(/\S+/g)].map((m): Word => ({ text: m[0], x0: x + m.index * each, x1: x + (m.index + m[0].length) * each, y0: y - tall, y1: y }));
      });
      pages.push({ canvas, lines: items.map((i) => i.str).join("").length > 80 ? lines : null,
        text: items.map((item) => ({ str: item.str, x: item.transform[4], y: item.transform[5] })) });
    }
    return pages;
  } catch (error) {
    if (error instanceof ScanError) throw error;
    throw new ScanError("pdf_render", "Failed to render PDF page");
  } finally {
    void opening.destroy();
  }
}

/** Text recognition, started only when a page needs it. One job at a time. */
class Reader {
  private worker: Promise<import("tesseract.js").Worker> | null = null;
  private setting = "";

  private async ready(setting: "page" | "line" | "digits" | "digit") {
    this.worker ??= import("tesseract.js").then((t) => t.createWorker("eng", 1));
    const worker = await this.worker;
    if (this.setting !== setting) {
      const mode = { page: "11", line: "7", digits: "7", digit: "10" }[setting] as import("tesseract.js").PSM;
      await worker.setParameters({ tessedit_pageseg_mode: mode, tessedit_char_whitelist: setting.startsWith("digit") ? "0123456789" : "", user_defined_dpi: "200" });
      this.setting = setting;
    }
    return worker;
  }

  async page(canvas: HTMLCanvasElement): Promise<{ lines: Word[][]; text: string }> {
    const { data } = await (await this.ready("page")).recognize(canvas, {}, { text: true, blocks: true });
    const lines = (data.blocks ?? []).flatMap((block) => block.paragraphs.flatMap((p) => p.lines.map((line) =>
      line.words.map((w): Word => ({ text: w.text, x0: w.bbox.x0, y0: w.bbox.y0, x1: w.bbox.x1, y1: w.bbox.y1 })))));
    return { lines, text: data.text };
  }

  async box(canvas: HTMLCanvasElement, kind: "line" | "digits" | "digit"): Promise<{ text: string; confidence: number }> {
    const { data } = await (await this.ready(kind)).recognize(canvas);
    return { text: data.text.replace(/\s+/g, " ").trim(), confidence: data.confidence };
  }

  async stop() {
    try { await (await this.worker)?.terminate(); } catch { /* it never started */ }
  }
}

function greyOf(canvas: HTMLCanvasElement): Grey {
  const { data, width, height } = canvas.getContext("2d", { willReadFrequently: true })!.getImageData(0, 0, canvas.width, canvas.height);
  const grey = new Uint8ClampedArray(width * height);
  // A blue pen is dark in red light, and printed grey lines are not: red counts most.
  for (let i = 0; i < grey.length; i++) grey[i] = 0.6 * data[i * 4] + 0.35 * data[i * 4 + 1] + 0.05 * data[i * 4 + 2];
  return { width, height, data: grey };
}

/** Grey values as a picture with a white margin. */
function pictureOf({ width, height, data }: Grey, margin: number, keep?: Uint8Array, from = 0, to = width): HTMLCanvasElement {
  const [canvas, context] = drawing(to - from + 2 * margin, height + 2 * margin);
  const image = context.createImageData(to - from, height);
  for (let y = 0; y < height; y++) for (let x = from; x < to; x++) {
    const i = (y * (to - from) + x - from) * 4, v = keep && !keep[y * width + x] ? 255 : data[y * width + x];
    image.data[i] = image.data[i + 1] = image.data[i + 2] = v;
    image.data[i + 3] = 255;
  }
  context.putImageData(image, margin, margin);
  return canvas;
}

/** The writing between two columns, cut close around the ink. */
function digitPicture(cut: Grey, ink: Uint8Array, from: number, to: number): HTMLCanvasElement {
  let left = to, right = from, top = cut.height, bottom = 0;
  for (let y = 0; y < cut.height; y++) for (let x = from; x < to; x++) {
    if (!ink[y * cut.width + x]) continue;
    left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
  }
  const whole = pictureOf(cut, 0, ink);
  const [canvas, context] = drawing(right - left + 1, bottom - top + 1);
  context.drawImage(whole, -left, -top);
  return canvas;
}

function inOneRow(digits: HTMLCanvasElement[]): HTMLCanvasElement {
  const TALL = 42, GAP = 12, EDGE = 24;
  const widths = digits.map((d) => Math.max(5, Math.min(40, (d.width * TALL) / d.height)));
  const [canvas, context] = drawing(widths.reduce((a, b) => a + b + GAP, 0) - GAP + 2 * EDGE, TALL + 2 * EDGE);
  context.imageSmoothingQuality = "high";
  let x = EDGE;
  digits.forEach((digit, i) => { context.drawImage(digit, x, EDGE, widths[i], TALL); x += widths[i] + GAP; });
  return canvas;
}

const PX = 3; // pixels to a point: capitals written by hand come out about 40 high, which is read best
const EMPTY = 0.0035; // less ink than a full stop

/** What is written in one box, or "" when it is empty. */
async function readBox(grey: Grey, fitted: FittedPage, box: PlacedField["boxes"][number], reader: Reader): Promise<BoxRead> {
  const cut = cutOut(grey, fitted.place, box, PX);
  const { width, height } = cut;
  const cell = width / (box.cells ?? 1);
  const dividers = Array.from({ length: (box.cells ?? 1) - 1 }, (_, i) => (i + 1) * cell);
  const ink = onlyWriting(inkOf(cut), width, height, PX, dividers);
  if (!box.cells) {
    if (inkShare(ink, width, height, PX) < EMPTY) return { text: "", sure: true };
    const { text, confidence } = await reader.box(pictureOf(cut, 12, ink), "line");
    const tidy = text.replace(/^[\s|_[\]{}~=-]+|[\s|_[\]{}~=]+$/g, "");
    // A digit in a text is easily misread without the reader noticing.
    return { text: tidy, sure: !!tidy && confidence >= (/\d/.test(tidy) ? 95 : 85) };
  }
  const filled = Array.from({ length: box.cells }, (_, i) => inkShare(ink, width, height, 4, Math.round(i * cell), Math.round((i + 1) * cell)) > 0.012);
  const count = filled.filter(Boolean).length;
  if (count === 0) return { text: "", sure: true };
  // Written far apart in their boxes, digits are read badly; side by side and equally tall they look like print.
  const digits = filled.flatMap((has, i) => (has ? [digitPicture(cut, ink, Math.round(i * cell), Math.round((i + 1) * cell))] : []));
  const whole = await reader.box(inOneRow(digits), "digits");
  const together = whole.text.replace(/\D/g, "");
  if (together.length === count && whole.confidence >= 85) return { text: together, sure: true };
  let text = "", sure = together.length === count;
  for (const digit of digits) {
    const one = await reader.box(inOneRow([digit]), "digit");
    text += one.text.replace(/\D/g, "").slice(0, 1);
    sure = sure && one.confidence >= 85;
  }
  // The two ways of reading have to say the same to be trusted.
  return text.length === count ? { text, sure: sure && text === together } : { text: together.length === count ? together : text, sure: false };
}

const around = (boxes: Box[], right: number): Box => {
  const x = Math.min(...boxes.map((b) => b.x)) - 3, y = Math.min(...boxes.map((b) => b.y)) - 3;
  return { x, y, width: Math.max(...boxes.map((b) => b.x + b.width)) + right - x, height: Math.max(...boxes.map((b) => b.y + b.height)) + 3 - y };
};

/** Text the PDF holds inside this box and nowhere else, or null. */
function typedIn(lines: Word[][], x0: number, x1: number, cells?: number): BoxRead | null {
  if (!lines.length || lines.some((line) => line[0].x0 < x0 - 6 || line[line.length - 1].x1 > x1 + 6)) return null;
  const words = lines.flat().sort((a, b) => a.x0 - b.x0);
  return { text: words.map((w) => w.text).join(cells ? "" : " "), sure: true };
}

/** One piece of PDF text can run through two boxes. What was seen in the box then tells which part of it belongs here. */
function sharedText(lines: Word[][], seen: BoxRead, cells?: number): BoxRead {
  if (!seen.text) return seen;
  const flat = (text: string) => text.replace(/\s/g, "").toLowerCase();
  let best: { text: string; miss: number } | null = null;
  for (const words of lines.map((line) => line.map((w) => w.text))) {
    for (let from = 0; from < words.length; from++) for (let to = from + 1; to <= words.length; to++) {
      const text = words.slice(from, to).join(cells ? "" : " ");
      if (cells && !new RegExp(`^\\d{1,${cells}}$`).test(text)) continue;
      const miss = editDistance(flat(text), flat(seen.text)) / Math.max(flat(text).length, flat(seen.text).length);
      if (!best || miss < best.miss) best = { text, miss };
    }
  }
  return best && best.miss < 0.35 ? { text: best.text, sure: true } : seen;
}

/** Reads the boxes of one page of the school's form. Answers already known from the PDF itself are kept. */
async function readFormPage(page: Page, fitted: FittedPage, readers: Reader[], read: Map<string, BoxRead>, pictures: Record<string, string>, onField: () => void) {
  const grey = greyOf(page.canvas);
  const lines = page.lines ?? [];
  const waiting = FORM.fields.filter((f) => f.page === fitted.page);
  const readField = async (field: PlacedField, reader: Reader) => {
    if (read.get(field.name)?.text) return;
    const marks = field.ticks.map((tick) => {
      const cut = cutOut(grey, fitted.place, tick, 4);
      return { id: tick.id, ink: inkShare(onlyWriting(inkOf(cut), cut.width, cut.height, 4), cut.width, cut.height, 6) };
    });
    // Beside a real mark, a much fainter one is a slip of the pen or the end of the neighbour's tick.
    const strongest = Math.max(0, ...marks.map((m) => m.ink));
    const ticked = new Set(marks.filter((m) => m.ink > 0.06 && (field.many || m.ink > strongest * 0.4)).map((m) => m.id));
    const boxes = new Map<string, BoxRead>();
    for (const box of field.boxes) {
      const [x0, y0] = fitted.place(box.x, box.y), [x1, y1] = fitted.place(box.x + box.width, box.y + box.height);
      const inRow = lines.filter((line) => line.some((w) => w.x0 < x1 && w.x1 > x0 && (w.y0 + w.y1) / 2 > y0 && (w.y0 + w.y1) / 2 < y1));
      // Some apps draw the arrow of a drop-down list into the saved file; it is not an answer.
      const writable = page.lines && field.list ? { ...box, width: box.width - 22 } : box;
      boxes.set(box.id, typedIn(inRow, x0, x1, box.cells) ?? sharedText(inRow, await readBox(grey, fitted, writable, reader), box.cells));
    }
    const answer = answerOf(field, (box) => boxes.get(box.id)!, (tick) => ticked.has(tick.id));
    read.set(field.name, answer);
    if (field.name !== "papers" && (answer.text || !answer.sure)) {
      const area = around([...field.boxes, ...field.ticks], field.ticks.length ? 34 : 3);
      pictures[field.name] = pictureOf(cutOut(grey, fitted.place, area, 2), 0).toDataURL("image/jpeg", 0.7);
    }
  };
  await Promise.all(readers.map(async (reader) => {
    for (let field = waiting.shift(); field; field = waiting.shift()) { await readField(field, reader); onField(); }
  }));
}

function turned(canvas: HTMLCanvasElement, quarter: number): HTMLCanvasElement {
  const side = quarter % 2 === 1;
  const [out, context] = drawing(side ? canvas.height : canvas.width, side ? canvas.width : canvas.height);
  context.translate(out.width / 2, out.height / 2);
  context.rotate((quarter * Math.PI) / 2);
  context.drawImage(canvas, -canvas.width / 2, -canvas.height / 2);
  return out;
}

export async function readDocument(files: File[], fieldGroups: FieldGroup[], ownForm: boolean, onProgress: (percent: number) => void, onPreview?: (url: string) => void): Promise<ScanResult> {
  const result: ScanResult = { mode: "typed", fields: {}, unsure: [], pictures: {}, papers: [], missingPages: null, preview: "" };
  const values = new Map<string, string>();
  const pages: Page[] = [];
  for (const file of files) {
    const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
    pages.push(...(isPdf ? await openPdf(file, values) : [await openPhoto(file)]));
  }
  result.preview = pages[0].canvas.toDataURL("image/jpeg", 0.6);
  onPreview?.(result.preview);
  onProgress(15);

  // Several boxes at once; each reader takes memory, so few on a small machine.
  const readers = Array.from({ length: Math.min(4, Math.max(1, Math.floor((navigator.hardwareConcurrency || 2) / 2))) }, () => new Reader());
  const [reader] = readers;
  try {
    const typed = ownForm ? readFormFields(values) : null;
    const read = typed ?? new Map<string, BoxRead>();
    const seen = new Set<number>();
    const loose: string[] = [];
    let recognised = false;

    for (const [index, page] of pages.entries()) {
      const from = 15 + (80 * index) / pages.length, share = 80 / pages.length;
      onProgress(Math.round(from));
      let fitted = ownForm && page.lines ? fitPage(page.lines, page.canvas) : null;
      if (!page.lines) {
        // A photo of an Aadhaar card: its QR code is exact, reading the print is guesswork.
        const card = await readAadhaarQr(await decodeQr(page.canvas));
        if (card) return { ...result, mode: "qr", fields: fromAadhaar(card, fieldGroups) };
        recognised = true;
        let found = await reader.page(page.canvas);
        fitted = ownForm ? fitPage(found.lines, page.canvas) : null;
        for (let quarter = 1; ownForm && !fitted && quarter < 4 && found.lines.length > 4; quarter++) {
          const canvas = turned(page.canvas, quarter); // held sideways or upside down
          const again = await reader.page(canvas);
          fitted = fitPage(again.lines, canvas);
          if (fitted) { page.canvas = canvas; found = again; }
        }
        loose.push(found.text);
      }
      if (!fitted || seen.has(fitted.page)) continue;
      seen.add(fitted.page);
      const fields = FORM.fields.filter((f) => f.page === fitted.page).length;
      let done = 0;
      await readFormPage(page, fitted, readers, read, result.pictures, () => onProgress(Math.round(from + share * (0.35 + (0.65 * ++done) / fields))));
    }

    if (typed || seen.size > 0) {
      const { fields, unsure, papers } = collectAnswers(read);
      const missing = typed ? [] : Array.from({ length: FORM.pages }, (_, i) => i).filter((i) => !seen.has(i)).map((i) => i + 1);
      return { ...result, mode: recognised ? "read" : "typed", fields, unsure, papers, missingPages: missing };
    }
    const former = ownForm ? readAdmissionForm(pages.map((page) => page.text)) : null;
    if (former) return { ...result, fields: former };
    const text = recognised ? loose.join("\n") : pages.flatMap((page) => [...page.text].sort((a, b) => (Math.abs(a.y - b.y) > 5 ? b.y - a.y : a.x - b.x)).map((item) => item.str)).join("\n");
    return { ...result, mode: recognised ? "read" : "typed", fields: extractFieldsFromText(text, fieldGroups) };
  } catch (error) {
    if (error instanceof ScanError) throw error;
    console.error(error);
    throw new ScanError("ocr_engine", "Text recognition failed");
  } finally {
    await Promise.all(readers.map((r) => r.stop()));
  }
}
