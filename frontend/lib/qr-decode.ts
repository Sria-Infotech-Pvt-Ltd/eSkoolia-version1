/**
 * Finds a QR code in a photo or a camera frame, in every browser.
 * The browser's own reader is quickest; Chrome and Edge on Windows, Firefox and Safari have none, so jsQR reads the rest.
 */

interface QrReader { detect(source: CanvasImageSource): Promise<Array<{ rawValue: string }>> }
interface QrReaderClass { new (options: { formats: string[] }): QrReader; getSupportedFormats(): Promise<string[]> }
type Picture = HTMLVideoElement | HTMLCanvasElement | ImageBitmap;
interface Area { x: number; y: number; width: number; height: number }

let reader: Promise<QrReader | null> | undefined;

function browserReader(): Promise<QrReader | null> {
  reader ??= (async () => {
    const Reader = (globalThis as { BarcodeDetector?: QrReaderClass }).BarcodeDetector;
    if (!Reader || !(await Reader.getSupportedFormats()).includes("qr_code")) return null;
    return new Reader({ formats: ["qr_code"] });
  })().catch(() => null);
  return reader;
}

const sizeOf = (picture: Picture) =>
  picture instanceof HTMLVideoElement ? { width: picture.videoWidth, height: picture.videoHeight } : { width: picture.width, height: picture.height };

/** Reads one area of the picture, drawn so that its longer side is `longest` pixels at most. */
async function readArea(picture: Picture, area: Area, longest: number): Promise<string> {
  const scale = Math.min(1, longest / Math.max(area.width, area.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(area.width * scale));
  canvas.height = Math.max(1, Math.round(area.height * scale));
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return "";
  context.drawImage(picture, area.x, area.y, area.width, area.height, 0, 0, canvas.width, canvas.height);
  const { data, width, height } = context.getImageData(0, 0, canvas.width, canvas.height);
  const { default: jsQR } = await import("jsqr");
  return jsQR(data, width, height, { inversionAttempts: "dontInvert" })?.data ?? "";
}

async function withBrowserReader(picture: Picture): Promise<string> {
  try {
    return (await (await browserReader())?.detect(picture))?.[0]?.rawValue ?? "";
  } catch {
    return "";
  }
}

let frame = 0;
/** One camera frame. Looks at the middle, where people hold the card, and every third time at the whole frame. */
export async function decodeQrFrame(video: HTMLVideoElement): Promise<string> {
  const found = await withBrowserReader(video);
  if (found || (await browserReader())) return found;
  const { width, height } = sizeOf(video);
  if (!width || !height) return "";
  const side = Math.min(width, height);
  const middle = { x: (width - side) / 2, y: (height - side) / 2, width: side, height: side };
  return readArea(video, ++frame % 3 ? middle : { x: 0, y: 0, width, height }, 1280);
}

/** The areas of a photo to look at, the likeliest first: the whole picture, then overlapping parts for a small code on a large page. */
export function areasToTry(width: number, height: number): Array<[Area, number]> {
  const whole = { x: 0, y: 0, width, height };
  const tries: Array<[Area, number]> = [[whole, 1000], [whole, 1800]];
  const side = Math.round(Math.min(width, height) / 2);
  if (side < 300) return tries;
  const steps = (length: number) => { const count = Math.ceil((length - side) / (side / 2)); return Array.from({ length: count + 1 }, (_, i) => Math.round((i * (length - side)) / count)); };
  for (const y of steps(height)) for (const x of steps(width)) tries.push([{ x, y, width: side, height: side }, 1200]);
  return tries;
}

/** The text of the QR code in a photo or a drawn page, or "" when there is none that can be read. */
export async function decodeQr(source: Blob | HTMLCanvasElement): Promise<string> {
  let picture: ImageBitmap | HTMLCanvasElement;
  try {
    picture = source instanceof HTMLCanvasElement ? source : await createImageBitmap(source); // turns a phone photo upright
  } catch {
    return ""; // not a picture this browser can open
  }
  try {
    const found = await withBrowserReader(picture);
    if (found) return found;
    for (const [area, longest] of areasToTry(picture.width, picture.height)) {
      const text = await readArea(picture, area, longest);
      if (text) return text;
      await new Promise((resolve) => setTimeout(resolve)); // keep the page alive between looks
    }
    return "";
  } catch {
    return "";
  } finally {
    if ("close" in picture) picture.close();
  }
}
