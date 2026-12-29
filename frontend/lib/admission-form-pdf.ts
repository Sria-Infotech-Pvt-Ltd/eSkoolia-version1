/**
 * Draws the admission form as a PDF that parents fill in on a phone or computer, or print and fill in by hand.
 * A PDF opens on every phone; the web page that was shared before did not.
 */
import { drawPdfHeader, fillNames, type PrintBranding } from "@/lib/document-branding";
import { BOX_HEIGHT, FORM, LABEL_SIZE, MARGIN, PAGE, PAPERS, TICK_SIZE, type AnswerBox, type PlacedField, type TickBox } from "@/lib/admission-form-layout";

export interface FormLists { classes: string[]; states: string[]; languages: string[] }

const INK: [number, number, number] = [24, 27, 42];
const QUIET: [number, number, number] = [95, 99, 118];
/** Light enough to drop out when a scan is read, dark enough to write in. */
const LINE: [number, number, number] = [172, 178, 198];
const DECLARATION = "I confirm that what is written on this form is true and complete. I agree that the school keeps it for the admission of {studentName} and for running the school, and I will tell the school when something changes.";
/** jsPDF's built-in letters stop at Latin; anything else would print as wrong signs. */
const latin = (text: string) => text.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, "-").replace(/₹/g, "Rs ").replace(/[^\x20-\x7e\xa0-\xff\n]/g, "");

export function formFileName(school: string): string {
  return `Admission-Form-${school.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "") || "School"}.pdf`;
}

export async function buildAdmissionForm(branding: PrintBranding, lists: FormLists): Promise<Blob> {
  const { jsPDF, AcroFormCheckBox, AcroFormComboBox, AcroFormTextField } = await import("jspdf");
  // Not `compress`: jsPDF then writes the list of boxes in a way that leaves them out, and phones show none.
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  doc.setProperties({ title: `Admission form - ${latin(branding.school.name || "School")}` });
  const write = (text: string, x: number, y: number, size: number, style: "normal" | "bold" = "normal", colour = INK, options?: { align?: "right" | "center"; maxWidth?: number }) => {
    doc.setFont("helvetica", style);
    doc.setFontSize(size);
    doc.setTextColor(...colour);
    doc.text(latin(text), x, y, options);
  };

  const drawBox = (field: PlacedField, box: AnswerBox) => {
    doc.setDrawColor(...LINE);
    doc.setLineWidth(0.8);
    doc.rect(box.x, box.y, box.width, box.height);
    doc.setLineWidth(0.4);
    for (let i = 1; i < (box.cells ?? 1); i++) doc.line(box.x + (i * box.width) / box.cells!, box.y, box.x + (i * box.width) / box.cells!, box.y + box.height);
    const options = field.list ? lists[field.list].map(latin).filter(Boolean) : [];
    const answer = options.length ? new AcroFormComboBox() : new AcroFormTextField();
    Object.assign(answer, { fieldName: box.id, x: box.x + 1, y: box.y + 1, width: box.width - 2, height: box.height - 2, fontName: "helvetica", fontSize: 11, maxFontSize: 11 }); // not `required`: Adobe outlines those in red, as if something were wrong
    if ("setOptions" in answer) {
      answer.setOptions(["", ...options]);
      answer.combo = true;
      answer.edit = true; // a class or language that is not on the list can still be typed
    } else if (box.cells) {
      Object.assign(answer, { maxLength: box.cells, comb: true });
    }
    doc.addField(answer);
  };
  // jsPDF's own tick shows as a black corner in Chrome and on Android, so the tick is drawn here.
  const { CheckBox } = doc.AcroForm.Appearance as unknown as { CheckBox: { YesNormal(box: object): object } }; // typed wrongly in jsPDF
  const mark = (picture: string) => (box: object) => Object.assign(CheckBox.YesNormal(box), { stream: picture });
  const states = { On: mark("q 1.8 w 1 J 1 j 0.1 0.12 0.4 RG 2.5 6 m 5 3 l 10 10 l S Q"), Off: mark("q Q") };
  const drawTick = (tick: TickBox, text: string, size: number) => {
    doc.setDrawColor(...LINE);
    doc.setLineWidth(0.8);
    doc.rect(tick.x, tick.y, tick.width, tick.height);
    const box = new AcroFormCheckBox();
    Object.assign(box, { fieldName: tick.id, x: tick.x, y: tick.y, width: tick.width, height: tick.height, appearanceState: "Off", value: "Off", appearanceStreamContent: { N: states, D: states } });
    doc.addField(box);
    write(text, tick.x + TICK_SIZE + 4, tick.y + 9.5, size);
  };

  for (let page = 0; page < FORM.pages; page++) {
    if (page > 0) doc.addPage();
    if (page === 0) {
      await drawPdfHeader(doc, branding, { x: MARGIN, y: 20, width: PAGE.width - 2 * MARGIN, maxHeight: 66 });
      write(`Admission form${branding.academicYear ? ` ${branding.academicYear}` : ""}`, PAGE.width / 2, 106, 14, "bold", INK, { align: "center" });
      write("On a phone: tap a box, type, then save and send this file back to the school. If the boxes do not open, open the file in", MARGIN, 121, 8.2, "normal", QUIET);
      write("Google Drive or Adobe Acrobat Reader. By hand: BLOCK LETTERS, black or blue pen, one digit in each small box. * = needed.", MARGIN, 131.5, 8.2, "normal", QUIET);
    }
    for (const heading of FORM.headings.filter((h) => h.page === page)) {
      doc.setFillColor(238, 236, 250);
      doc.rect(MARGIN - 6, heading.y - 11, PAGE.width - 2 * MARGIN + 12, 15, "F");
      write(heading.text, heading.x, heading.y, 9.8, "bold");
    }
    for (const note of FORM.notes.filter((n) => n.page === page)) write(note.text, note.x, note.y, 8.2, "normal", QUIET, { align: "right" });
    for (const field of FORM.fields.filter((f) => f.page === page)) {
      write(field.label + (field.needed ? " *" : ""), field.at.x, field.at.y, LABEL_SIZE, "normal", QUIET);
      field.boxes.forEach((box) => drawBox(field, box));
      field.ticks.forEach((tick, i) => drawTick(tick, field.name === "papers" ? PAPERS[i][1] : tick.value, 9.5));
    }
    write(`Page ${page + 1} of ${FORM.pages}`, PAGE.width - MARGIN, PAGE.height - 18, 8, "normal", QUIET, { align: "right" });
    write(latin(branding.school.name), MARGIN, PAGE.height - 18, 8, "normal", QUIET);
  }

  const wording = latin(fillNames(branding.declarations.admission?.trim() || DECLARATION, { studentName: "my child" }));
  doc.setFont("helvetica", "normal");
  const room = FORM.fields.find((f) => f.name === "signedBy")!.at.y - FORM.declarationTop - 16;
  let size = 9.5;
  let lines: string[];
  do { doc.setFontSize(size); lines = doc.splitTextToSize(wording, PAGE.width - 2 * MARGIN); size -= 0.5; } while (lines.length * (size + 0.5) * 1.3 > room && size > 5);
  doc.setTextColor(...INK);
  doc.text(lines, MARGIN, FORM.declarationTop + 10, { lineHeightFactor: 1.3 });

  const under = FORM.signatureBottom + 62;
  doc.setDrawColor(...LINE);
  for (const [i, who] of ["Signature of the parent or guardian", "For the office: checked by, date and stamp"].entries()) {
    const x = MARGIN + i * ((PAGE.width - 2 * MARGIN + 13) / 2);
    doc.line(x, under, x + (PAGE.width - 2 * MARGIN - 13) / 2, under);
    write(who, x, under + 11, 8.5, "normal", QUIET);
  }
  const { name, phone, email } = branding.school;
  const back = [email && `email it to ${email}`, phone && `send it to ${phone}`].filter(Boolean).join(" or ");
  write(`When you are done: save the file and ${back || `give it back to ${name || "the school"}`}. You can sign on paper when you visit the school.`,
    MARGIN, under + 34, 9, "bold", INK, { maxWidth: PAGE.width - 2 * MARGIN });
  // The letters typed answers are written in. jsPDF leaves this out, and some apps then show nothing while typing.
  const list = (doc.internal as unknown as { acroformPlugin: { acroFormDictionaryRoot: object } }).acroformPlugin.acroFormDictionaryRoot;
  Object.assign(list, { DA: "/F1 11 Tf 0 g" });
  Object.defineProperty(list, "DR", { value: "2 0 R", configurable: false });
  return doc.output("blob");
}
