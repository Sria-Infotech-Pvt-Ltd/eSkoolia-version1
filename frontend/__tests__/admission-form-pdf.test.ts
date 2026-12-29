/** @jest-environment node */
/** The fillable form. Set WRITE_FORM to a folder to look at the file. */
import { writeFileSync } from "node:fs";
import { buildAdmissionForm, formFileName } from "@/lib/admission-form-pdf";
import { FORM, PAGE } from "@/lib/admission-form-layout";
import { EMPTY_PRINT_BRANDING } from "@/lib/document-branding";

jest.mock("@/lib/api-auth", () => ({}));

test("boxes stay on the page, do not overlap, and every label is different", () => {
  const boxes = FORM.fields.flatMap((f) => [...f.boxes, ...f.ticks].map((b) => ({ ...b, page: f.page })));
  for (const b of boxes) expect(b.x >= 30 && b.y > 40 && b.x + b.width <= PAGE.width - 30 && b.y + b.height < PAGE.height - 30).toBe(true);
  for (const a of boxes) for (const b of boxes) if (a !== b && a.page === b.page)
    expect(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y).toBe(true);
  expect(new Set(boxes.map((b) => b.id)).size).toBe(boxes.length);
  expect(new Set(FORM.fields.map((f) => f.label)).size).toBe(FORM.fields.length);
});

test("makes one PDF with a box for every answer", async () => {
  const blob = await buildAdmissionForm({ ...EMPTY_PRINT_BRANDING, academicYear: "2026-27", school: { name: "Green Valley School", address: "Guntur", phone: "9000000001", email: "office@example.com" } },
    { classes: ["LKG", "Grade 1"], states: ["Andhra Pradesh", "Telangana"], languages: ["Telugu", "Hindi"] });
  const bytes = Buffer.from(await blob.arrayBuffer());
  if (process.env.WRITE_FORM) writeFileSync(process.env.WRITE_FORM, bytes);
  const text = bytes.toString("latin1");
  expect(text.startsWith("%PDF")).toBe(true);
  for (const id of FORM.fields.flatMap((f) => [...f.boxes, ...f.ticks].map((b) => b.id))) expect(text).toContain(`/T (${id})`);
});

test("the file name is safe on any phone", () => expect(formFileName("St. Mary's / Guntur")).toBe("Admission-Form-St-Mary-s-Guntur.pdf"));
