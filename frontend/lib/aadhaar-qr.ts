/**
 * Reads the QR code printed on an Aadhaar card or letter. Everything happens in
 * the browser: the code's contents are never sent or stored by this file.
 *
 * Two kinds are in use: an older one holding XML, and the "secure" one, which is
 * one very long number (gzip-compressed text split by byte 255, then the photo).
 */

export interface AadhaarPerson {
  firstName: string;
  lastName: string;
  /** As printed; pass it through parseFormDate. Empty when the card only has a year. */
  dateOfBirth: string;
  gender: string;
  /** Who the card names as "S/O", "D/O" or "C/O". */
  guardianName: string;
  guardianRelation: string;
  addressLine: string;
  city: string;
  district: string;
  stateName: string;
  pincode: string;
  /** Only the older code has the whole number; the secure one leaves it out. */
  aadhaarNo: string;
}

const SECURE_FIELDS = [
  "status", "reference", "name", "dob", "gender", "co", "dist", "lm", "house", "loc", "pc", "po", "state", "street", "subdist", "vtc",
] as const;

const GENDERS: Record<string, string> = { M: "MALE", F: "FEMALE", T: "OTHER" };

function toPerson(raw: Record<string, string>): AadhaarPerson | null {
  const get = (key: string) => (raw[key] ?? "").replace(/\s+/g, " ").trim();
  const names = get("name").split(" ").filter(Boolean);
  if (names.length === 0) return null;
  const careOf = get("co");
  const prefix = careOf.match(/^\s*([SDWCH])\s*\/\s*O\b\.?\s*[:,-]?\s*/i);
  const relation = (prefix?.[1] ?? "").toUpperCase();
  const spouse = relation === "W" || relation === "H";
  const guardianName = spouse ? "" : careOf.slice(prefix?.[0].length ?? 0).trim();
  const city = get("vtc");
  const address = [get("house"), get("street"), get("lm"), get("loc")].filter((part) => part && part.toLowerCase() !== city.toLowerCase());
  return {
    firstName: names.length > 1 ? names.slice(0, -1).join(" ") : names[0],
    lastName: names.length > 1 ? names[names.length - 1] : "",
    dateOfBirth: get("dob"),
    gender: GENDERS[get("gender").charAt(0).toUpperCase()] ?? "",
    guardianName,
    guardianRelation: !guardianName ? "" : relation === "S" || relation === "D" ? "Father" : "Guardian",
    addressLine: [...new Set(address)].join(", "),
    city,
    district: get("dist"),
    stateName: get("state"),
    pincode: get("pc"),
    aadhaarNo: /^\d{12}$/.test(get("uid")) ? get("uid") : "",
  };
}

function readXml(text: string): AadhaarPerson | null {
  const tag = text.match(/<PrintLetterBarcodeData\b[\s\S]*/i)?.[0];
  if (!tag) return null;
  const plain = (value: string) => value
    .replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  return toPerson(Object.fromEntries([...tag.matchAll(/([a-z]+)\s*=\s*"([^"]*)"/gi)].map((m) => [m[1].toLowerCase(), plain(m[2])])));
}

async function readSecure(text: string): Promise<AadhaarPerson | null> {
  const hex = BigInt(text).toString(16);
  const even = hex.length % 2 ? `0${hex}` : hex;
  const packed = Uint8Array.from(even.match(/../g) ?? [], (pair) => parseInt(pair, 16));
  if (packed[0] !== 0x1f || packed[1] !== 0x8b) return null;
  const bytes = new Uint8Array(await new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());

  const parts: string[] = [];
  const latin1 = new TextDecoder("iso-8859-1");
  for (let start = 0; parts.length <= SECURE_FIELDS.length;) {
    const end = bytes.indexOf(255, start);
    if (end < 0) break;
    parts.push(latin1.decode(bytes.subarray(start, end)));
    start = end + 1;
  }
  if (/^V\d/.test(parts[0] ?? "")) parts.shift(); // newer cards start with the layout's version
  if (parts.length < SECURE_FIELDS.length) return null;
  return toPerson(Object.fromEntries(SECURE_FIELDS.map((name, i) => [name, parts[i]])));
}

/** The person on the card, or null when the text is not a (whole) Aadhaar QR code. */
export async function readAadhaarQr(scanned: string): Promise<AadhaarPerson | null> {
  const text = scanned.trim();
  try {
    return /^\d{200,}$/.test(text) ? await readSecure(text) : readXml(text);
  } catch {
    return null; // cut short or damaged
  }
}
