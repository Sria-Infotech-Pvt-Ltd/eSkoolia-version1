/**
 * Finds where the printed form lies in a scan or photo, and which boxes have something written in them.
 * Only arithmetic: no browser, no text recognition. Pictures are grey values, 0 black to 255 white.
 */
import { FORM, LABEL_SIZE, type Box, type PlacedField } from "@/lib/admission-form-layout";

export interface Word { text: string; x0: number; y0: number; x1: number; y1: number }
export interface Grey { width: number; height: number; data: Uint8ClampedArray }
type Point = [number, number];
interface Pair { from: Point; to: Point }
/** Turns a place on the form (points) into a place in the picture (pixels). */
export type Place = (x: number, y: number) => Point;
export interface FittedPage { page: number; place: Place; found: number }

const letters = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");
/** Capital letters of the printed font are this much of its size. */
export const CAPITAL = 0.718;

/** How many letters have to be changed to turn one text into the other. */
export function editDistance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}

/** The printed labels among the words of a picture, forgiving a few misread letters. */
export function findLabels(lines: Word[][]): Array<{ field: PlacedField; at: Point }> {
  const hits: Array<{ field: PlacedField; at: Point; miss: number }> = [];
  for (const field of FORM.fields) {
    const wanted = letters(field.label);
    const count = field.label.split(/\s+/).length;
    let best: (typeof hits)[number] | undefined;
    for (const line of lines) {
      for (let start = 0; start < line.length; start++) {
        for (const size of [count, count - 1, count + 1]) {
          if (size < 1 || start + size > line.length) continue;
          const read = letters(line.slice(start, start + size).map((w) => w.text).join(""));
          if (!read || Math.abs(read.length - wanted.length) > 3) continue;
          const miss = editDistance(read, wanted) / wanted.length;
          if (miss <= (wanted.length < 9 ? 0.12 : 0.25) && (!best || miss < best.miss)) best = { field, at: [line[start].x0, line[start].y0], miss };
        }
      }
    }
    if (best) hits.push(best);
  }
  return hits;
}

/** Solves the linear equations by elimination; null when they have no single answer. */
function solve(rows: number[][]): number[] | null {
  const n = rows.length;
  for (let i = 0; i < n; i++) {
    let pivot = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(rows[r][i]) > Math.abs(rows[pivot][i])) pivot = r;
    if (Math.abs(rows[pivot][i]) < 1e-9) return null;
    [rows[i], rows[pivot]] = [rows[pivot], rows[i]];
    for (let r = 0; r < n; r++) {
      if (r === i) continue;
      const by = rows[r][i] / rows[i][i];
      for (let c = i; c <= n; c++) rows[r][c] -= by * rows[i][c];
    }
  }
  return rows.map((row, i) => row[n] / row[i]);
}

/** The flat page seen at an angle (a homography) that fits the pairs best. Form points are scaled to about 1 to keep the sums exact. */
function fitPlane(pairs: Pair[], tilt: boolean): Place | null {
  const S = 600, n = tilt ? 8 : 6;
  const span = Math.max(1, ...pairs.flatMap((p) => [Math.abs(p.to[0]), Math.abs(p.to[1])]));
  const sums = Array.from({ length: n }, () => new Array<number>(n + 1).fill(0));
  for (const { from, to } of pairs) {
    const [x, y] = [from[0] / S, from[1] / S], [u, v] = [to[0] / span, to[1] / span];
    for (const row of [[x, y, 1, 0, 0, 0, -u * x, -u * y, u], [0, 0, 0, x, y, 1, -v * x, -v * y, v]]) {
      const used = tilt ? row : [...row.slice(0, 6), row[8]];
      for (let i = 0; i < n; i++) for (let j = 0; j <= n; j++) sums[i][j] += used[i] * used[j];
    }
  }
  const h = solve(sums);
  if (!h) return null;
  return (px, py) => {
    const x = px / S, y = py / S, w = tilt ? h[6] * x + h[7] * y + 1 : 1;
    return [((h[0] * x + h[1] * y + h[2]) / w) * span, ((h[3] * x + h[4] * y + h[5]) / w) * span];
  };
}

const gap = (place: Place, pair: Pair) => { const [x, y] = place(...pair.from); return Math.hypot(x - pair.to[0], y - pair.to[1]); };

/**
 * Which page of the form the picture shows and how it lies, or null when it is not this form.
 * Labels that were read in the wrong place are left out of the sum.
 */
export function fitPage(lines: Word[][], picture: { width: number; height: number }): FittedPage | null {
  const labels = findLabels(lines);
  const perPage = Array.from({ length: FORM.pages }, (_, page) => labels.filter((l) => l.field.page === page));
  const page = perPage.reduce((best, list, i) => (list.length > perPage[best].length ? i : best), 0);
  const pairs = perPage[page].map(({ field, at }): Pair => ({ from: [field.at.x, field.at.y - CAPITAL * LABEL_SIZE], to: at }));
  const onPage = FORM.fields.filter((f) => f.page === page).length;
  if (pairs.length < Math.min(6, onPage)) return null;
  // The last page has few labels, all of them needed; the others may lose some to smudges.
  const near = Math.max(picture.width, picture.height) * 0.012;
  let agreed: Pair[] = [];
  const last = pairs.length;
  for (let i = 0; i < last; i++) for (let j = i + 1; j < last; j++) for (let k = j + 1; k < last; k += last > 14 ? 3 : 1) {
    const three = [pairs[i], pairs[j], pairs[k]];
    const [a, b, c] = three.map((p) => p.from);
    if (Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) < 20000) continue; // almost on one line
    const flat = fitPlane(three, false);
    if (!flat) continue;
    const with_ = pairs.filter((p) => gap(flat, p) < near * 2.5);
    if (with_.length > agreed.length) agreed = with_;
  }
  if (agreed.length < Math.min(5, onPage)) return null;
  let place = fitPlane(agreed, agreed.length >= 8);
  for (let round = 0; place && round < 3; round++) {
    const now: Place = place;
    const good = pairs.filter((p) => gap(now, p) < near);
    if (good.length < 5) break;
    agreed = good;
    place = fitPlane(good, good.length >= 8);
  }
  if (!place) return null;
  const base = place;
  const off = agreed.map((p) => { const [x, y] = base(...p.from); return { at: p.from, by: [p.to[0] - x, p.to[1] - y] as Point }; });
  // Paper bends: follow what the nearest labels say.
  const bent: Place = (x, y) => {
    const [px, py] = base(x, y);
    const close = off.map((o) => ({ o, d: Math.hypot(o.at[0] - x, (o.at[1] - y) * 1.5) + 15 })).sort((a, b) => a.d - b.d).slice(0, 4);
    const weight = close.reduce((sum, c) => sum + 1 / c.d, 0);
    return [px + close.reduce((sum, c) => sum + c.o.by[0] / c.d, 0) / weight, py + close.reduce((sum, c) => sum + c.o.by[1] / c.d, 0) / weight];
  };
  return { page, place: bent, found: agreed.length };
}

/** Straightens one box of the form out of the picture, `scale` pixels to a point. */
export function cutOut(picture: Grey, place: Place, box: Box, scale: number): Grey {
  const width = Math.max(1, Math.round(box.width * scale)), height = Math.max(1, Math.round(box.height * scale));
  const data = new Uint8ClampedArray(width * height);
  const at = (x: number, y: number) => picture.data[Math.min(picture.height - 1, Math.max(0, y)) * picture.width + Math.min(picture.width - 1, Math.max(0, x))];
  // The box is small, so its four corners place everything inside it.
  const [a, b, c, d] = [place(box.x, box.y), place(box.x + box.width, box.y), place(box.x, box.y + box.height), place(box.x + box.width, box.y + box.height)];
  for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) {
    const s = (i + 0.5) / width, t = (j + 0.5) / height;
    const x = (1 - t) * ((1 - s) * a[0] + s * b[0]) + t * ((1 - s) * c[0] + s * d[0]) - 0.5;
    const y = (1 - t) * ((1 - s) * a[1] + s * b[1]) + t * ((1 - s) * c[1] + s * d[1]) - 0.5;
    const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
    data[j * width + i] = (1 - fy) * ((1 - fx) * at(x0, y0) + fx * at(x0 + 1, y0)) + fy * ((1 - fx) * at(x0, y0 + 1) + fx * at(x0 + 1, y0 + 1));
  }
  return { width, height, data };
}

/** Pen marks as 1, paper as 0, whatever the light. */
export function inkOf(grey: Grey): Uint8Array {
  const count = new Uint32Array(256);
  for (const v of grey.data) count[v]++;
  let seen = 0, paper = 255;
  for (let v = 255; v >= 0; v--) { seen += count[v]; if (seen >= grey.data.length * 0.4) { paper = v; break; } }
  const limit = paper - Math.max(40, paper * 0.32); // the form's own lines are printed lighter than this
  return Uint8Array.from(grey.data, (v) => (v < limit ? 1 : 0));
}

/** Clears straight runs of ink of at least `long` pixels lying in the given rows, one pixel of slant allowed. */
function clearRuns(ink: Uint8Array, out: Uint8Array, width: number, height: number, long: number, across: boolean, inZone: (position: number) => boolean) {
  const lines = across ? height : width, length = across ? width : height;
  const index = (line: number, at: number) => (across ? line * width + at : at * width + line);
  for (let line = 0; line < lines; line++) {
    if (!inZone(line)) continue;
    const dark = (at: number) => ink[index(line, at)] || (line > 0 && ink[index(line - 1, at)]) || (line < lines - 1 && ink[index(line + 1, at)]);
    for (let at = 0, start = 0; at <= length; at++) {
      if (at < length && dark(at)) continue;
      if (at - start >= long) for (let k = start; k < at; k++) out[index(line, k)] = 0;
      start = at + 1;
    }
  }
}

/**
 * Leaves only the writing: takes away what is left of the printed frame along the edges and at the lines between
 * digits (`columns`), and specks smaller than a full stop. `point` is the number of pixels to a point.
 */
export function onlyWriting(ink: Uint8Array, width: number, height: number, point: number, columns: number[] = []): Uint8Array {
  const out = ink.slice();
  const reach = 4 * point;
  const small = Math.min(width, height);
  clearRuns(ink, out, width, height, Math.min(14 * point, small * 0.7), true, (y) => y < reach || y >= height - reach);
  clearRuns(ink, out, width, height, small * 0.7, false, (x) => x < reach || x >= width - reach || columns.some((c) => Math.abs(c - x) <= 2 * point));
  // Pieces of ink that hang together; the ones too small to be written are dust.
  const seen = new Uint8Array(out.length);
  for (let i = 0; i < out.length; i++) {
    if (!out[i] || seen[i]) continue;
    const piece = [i];
    seen[i] = 1;
    let left = width, right = 0, top = height, bottom = 0;
    for (let p = 0; p < piece.length; p++) {
      const x = piece[p] % width, y = (piece[p] - x) / width;
      left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy, n = ny * width + nx;
        if (nx >= 0 && ny >= 0 && nx < width && ny < height && out[n] && !seen[n]) { seen[n] = 1; piece.push(n); }
      }
    }
    const atEdge = left < point || top < point || right >= width - point || bottom >= height - point;
    const thin = Math.min(right - left, bottom - top) < 1.6 * point;
    if (piece.length < 0.8 * point * point || (atEdge && thin)) for (const n of piece) out[n] = 0;
  }
  return out;
}

/** Share of the area that is ink, leaving out `edge` pixels all round. */
export function inkShare(ink: Uint8Array, width: number, height: number, edge = 0, from = 0, to = width): number {
  let n = 0, all = 0;
  for (let y = edge; y < height - edge; y++) for (let x = from + edge; x < to - edge; x++) { n += ink[y * width + x]; all++; }
  return all ? n / all : 0;
}
