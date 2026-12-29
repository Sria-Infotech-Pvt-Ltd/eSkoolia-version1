/** The Aadhaar QR reader. Every person and number here is made up. */
import { gzipSync } from "node:zlib";
import { DecompressionStream as NodeDecompressionStream } from "node:stream/web";
import { Blob as NodeBlob } from "node:buffer";
import { TextDecoder as NodeTextDecoder } from "node:util";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { readAadhaarQr } from "@/lib/aadhaar-qr";
import { ScanFillModal, STUDENT_FIELD_GROUPS } from "@/components/students/ScanFillModal";
import { STAFF_FIELD_GROUPS } from "@/components/hr/staffScanFields";

beforeAll(() => {
  // jsdom leaves these out; every browser has them.
  Object.assign(globalThis, {
    DecompressionStream: NodeDecompressionStream, Blob: NodeBlob, TextDecoder: NodeTextDecoder,
    Response: class { constructor(private body: ReadableStream<Uint8Array>) {}
      async arrayBuffer() { const all: number[] = []; const r = this.body.getReader(); for (;;) { const { done, value } = await r.read(); if (done) return Uint8Array.from(all).buffer; all.push(...value); } } },
  });
});

const FIELDS = ["3", "000020260101101010101", "Asha Rani Testname", "14-03-2018", "F", "D/O: Ravi Testname", "Guntur", "Near Park", "12-3", "Main Road", "522001", "Guntur HO", "Andhra Pradesh", "Temple Street", "Guntur", "Guntur"];
const secure = (fields: string[]) => {
  const bytes = fields.flatMap((field) => [...Buffer.from(field, "latin1"), 255]).concat(Array.from({ length: 600 }, (_, i) => (i * 73) % 256));
  return BigInt("0x" + gzipSync(Buffer.from(bytes)).toString("hex")).toString();
};
const XML = '<?xml version="1.0" encoding="UTF-8"?>\n<PrintLetterBarcodeData uid="000011112222" name="Ravi Testname" gender="M" yob="1985" co="W/O: Someone" house="1 &amp; 2" street="Temple Street" vtc="Guntur" dist="Guntur" state="Andhra Pradesh" pc="522001" dob="05/06/1985"/>';

test.each([["first layout", FIELDS], ["newer layout", ["V2", ...FIELDS, "1234"]]])("reads the secure code, %s", async (_name, fields) => {
  expect(await readAadhaarQr(secure(fields))).toEqual({
    firstName: "Asha Rani", lastName: "Testname", dateOfBirth: "14-03-2018", gender: "FEMALE",
    guardianName: "Ravi Testname", guardianRelation: "Father", addressLine: "12-3, Temple Street, Near Park, Main Road",
    city: "Guntur", district: "Guntur", stateName: "Andhra Pradesh", pincode: "522001", aadhaarNo: "",
  });
});

test("reads the older code, and does not call a husband or wife a guardian", async () => {
  expect(await readAadhaarQr(XML)).toMatchObject({ firstName: "Ravi", lastName: "Testname", gender: "MALE", aadhaarNo: "000011112222", addressLine: "1 & 2, Temple Street", guardianName: "", guardianRelation: "" });
});

test("refuses anything that is not a whole Aadhaar code", async () => {
  for (const text of ["", "https://example.com", "9".repeat(900), secure(FIELDS).slice(0, 700), "<PrintLetterBarcodeData/>"]) expect(await readAadhaarQr(text)).toBeNull();
});

test("a handheld scan is shown for checking, then goes into the student form", async () => {
  const apply = jest.fn();
  render(<ScanFillModal fieldGroups={STUDENT_FIELD_GROUPS} onApply={apply} onClose={() => {}} />);
  const box = screen.getByLabelText("Handheld scanner");
  fireEvent.change(box, { target: { value: "not a card" } });
  expect(await screen.findByText(/not an Aadhaar QR code/)).toBeTruthy();
  fireEvent.change(box, { target: { value: secure(FIELDS) } });
  await waitFor(() => expect(screen.getByDisplayValue("Asha Rani")).toBeTruthy(), { timeout: 3000 });
  fireEvent.click(screen.getByText(/Apply to form/, { selector: "button" }));
  fireEvent.click(screen.getByText(/fill manually/, { selector: "span" }));
  expect(apply).toHaveBeenCalledWith(expect.objectContaining({ firstName: "Asha Rani", dateOfBirth: "14 / 03 / 2018", guardianName: "Ravi Testname", pincode: "522001", stateName: "Andhra Pradesh" }), { papers: [], files: [] });
});

test("a staff scan uses the staff form's own field names", async () => {
  render(<ScanFillModal fieldGroups={STAFF_FIELD_GROUPS} onApply={() => {}} onClose={() => {}} />);
  fireEvent.change(screen.getByLabelText("Handheld scanner"), { target: { value: XML } });
  await waitFor(() => expect(screen.getByDisplayValue("000011112222")).toBeTruthy(), { timeout: 3000 });
  expect(screen.getByDisplayValue("1 & 2, Temple Street")).toBeTruthy();
});
