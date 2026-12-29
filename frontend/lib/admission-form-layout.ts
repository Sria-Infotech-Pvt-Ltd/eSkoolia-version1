/**
 * Where everything stands on the school's admission form, in points from the page's top left corner.
 * The same places are used to draw the form and to read a filled copy, so the two cannot drift apart.
 * They never depend on the school: its header has a fixed space, and lists that differ per school are drop-downs.
 */
export const PAGE = { width: 595.28, height: 841.89 };
export const MARGIN = 36;
export const LABEL_SIZE = 8.5;

export interface Box { x: number; y: number; width: number; height: number }
export interface AnswerBox extends Box { /** Name of the box in the PDF. */ id: string; /** Digits are written one per cell. */ cells?: number }
export interface TickBox extends Box { id: string; value: string }
export interface PlacedField {
  name: string;
  label: string;
  /** Left end and baseline of the printed label. */
  at: { x: number; y: number };
  page: number;
  boxes: AnswerBox[];
  ticks: TickBox[];
  /** The office has to have this one. */
  needed?: boolean;
  /** A drop-down when filled in on a phone. */
  list?: "classes" | "states" | "languages";
  /** More than one tick is allowed. */
  many?: boolean;
}
export interface PlacedText { page: number; x: number; y: number; text: string }

interface Cell {
  name: string; label: string; wide?: boolean; needed?: boolean; list?: PlacedField["list"];
  /** Number of digits, or of digits in each part (day, month, year). */
  digits?: number | number[];
  ticks?: string[];
}
interface Section { title: string; note?: string; rows: Cell[][] }

export const PAPERS: Array<[string, string]> = [
  ["birth_certificate", "Birth certificate (needed for every child)"],
  ["aadhaar_card", "Aadhaar card of the child"],
  ["photos", "Passport size photos: 4 of the child, 1 of each parent"],
  ["transfer_certificate", "Transfer Certificate from the last school, if there was one"],
  ["marksheet", "Last report card or marksheet, if there is one"],
  ["caste_certificate", "Caste or income certificate (needed for OBC, SC, ST, EWS)"],
  ["udid_card", "Disability certificate or UDID card (needed if the child has special needs)"],
  ["vaccination", "Vaccination record"],
  ["address_proof", "Proof of address, for example a ration card or an electricity bill"],
  ["parent_id", "Aadhaar card or another ID of each parent"],
];

const FORM_PAGES: Section[][] = [
  [
    { title: "1. The child", rows: [
      [{ name: "firstName", label: "First name", needed: true }, { name: "lastName", label: "Last name (surname)", needed: true }],
      [{ name: "dateOfBirth", label: "Date of birth: day, month, year", needed: true, digits: [2, 2, 4] }, { name: "classApplied", label: "Class wanted", needed: true, list: "classes" }],
      [{ name: "gender", label: "Gender", needed: true, ticks: ["Female", "Male", "Other"] }, { name: "nationality", label: "Nationality", ticks: ["Indian", "Nepali", "Bhutanese", "Other"] }],
      [{ name: "bloodGroup", label: "Blood group, if known", wide: true, ticks: ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"] }],
      [{ name: "religion", label: "Religion", wide: true, ticks: ["Hindu", "Muslim", "Christian", "Sikh", "Buddhist", "Jain", "Other"] }],
      [{ name: "casteCategory", label: "Category", wide: true, ticks: ["General", "OBC", "SC", "ST", "EWS", "Other"] }],
      [{ name: "motherTongue", label: "Mother tongue", list: "languages" }, { name: "aadhaarNo", label: "Aadhaar number of the child", digits: 12 }],
    ] },
    { title: "2. Address and contact", rows: [
      [{ name: "addressLine", label: "House number, street and area", wide: true, needed: true }],
      [{ name: "city", label: "City, town or village", needed: true }, { name: "district", label: "District", needed: true }],
      [{ name: "stateName", label: "State", needed: true, list: "states" }, { name: "pincode", label: "Pincode", needed: true, digits: 6 }],
      [{ name: "phone", label: "Main mobile number for the school to call", needed: true, digits: 10 }, { name: "email", label: "Home email" }],
    ] },
    { title: "3. Last school", rows: [
      [{ name: "previousSchool", label: "Name and place of the last school, if there was one", wide: true }],
      [{ name: "pen", label: "PEN (student number from the last school)", digits: 11 }, { name: "abcId", label: "ABC ID, if the child has one" }],
    ] },
  ],
  [
    { title: "4. Parents", note: "Fill in at least one parent or guardian.", rows: [
      [{ name: "fatherName", label: "Father's full name" }, { name: "fatherPhone", label: "Father's mobile number", digits: 10 }],
      [{ name: "fatherEmail", label: "Father's email" }, { name: "fatherOccupation", label: "Father's occupation" }],
      [{ name: "motherName", label: "Mother's full name" }, { name: "motherPhone", label: "Mother's mobile number", digits: 10 }],
      [{ name: "motherEmail", label: "Mother's email" }, { name: "motherOccupation", label: "Mother's occupation" }],
      [{ name: "guardianName", label: "Guardian's full name, if someone else looks after the child" }, { name: "guardianPhone", label: "Guardian's mobile number", digits: 10 }],
      [{ name: "guardianRelation", label: "How is the guardian related to the child?" }, { name: "guardianEmail", label: "Guardian's email" }],
      [{ name: "mainContact", label: "Who gets the school's messages and the parent login? Tick one.", wide: true, ticks: ["Father", "Mother", "Guardian"] }],
    ] },
    { title: "5. Emergency contact, if the parents cannot be reached", rows: [
      [{ name: "emergencyContactName", label: "Emergency contact's name" }, { name: "emergencyContactMobile", label: "Emergency contact's mobile", digits: 10 }],
    ] },
    { title: "6. Health", rows: [
      [{ name: "medicalConditions", label: "Illnesses, for example asthma" }, { name: "allergies", label: "Allergies, for example nuts" }],
      [{ name: "currentMedications", label: "Medicines taken now" }, { name: "doctorName", label: "Doctor's name" }],
      [{ name: "heightCm", label: "Height in cm", digits: 3 }, { name: "weightKg", label: "Weight in kg", digits: 3 }],
      [{ name: "identityMark1", label: "Identity mark, for example mole on right cheek" }, { name: "identityMark2", label: "Second identity mark" }],
    ] },
    { title: "7. Special needs, if any", rows: [
      [{ name: "disabilityType", label: "Kind of disability" }, { name: "udidNumber", label: "UDID number" }],
      [{ name: "specialAccommodations", label: "Help needed at school, for example a wheelchair ramp or extra time in exams", wide: true }],
    ] },
  ],
];

const WIDTH = PAGE.width - 2 * MARGIN;
const GAP = 13;
const HALF = (WIDTH - GAP) / 2;
const ROW = 39.5;
const HEAD = 21;
export const BOX_HEIGHT = 24;
export const DIGIT_WIDTH = 20;
export const TICK_SIZE = 12;
/** The school's header, title and instructions stand above this on page 1. */
export const FIRST_PAGE_TOP = 148;
export const NEXT_PAGE_TOP = 46;

function place(cell: Cell, page: number, x: number, top: number): PlacedField {
  const width = cell.wide ? WIDTH : HALF;
  const field: PlacedField = { name: cell.name, label: cell.label, at: { x, y: top + LABEL_SIZE }, page, boxes: [], ticks: [], needed: cell.needed, list: cell.list };
  const y = top + LABEL_SIZE + 4;
  if (cell.ticks) {
    // Longer words get more room.
    const share = cell.ticks.map((value) => value.length + 6);
    const all = share.reduce((sum, part) => sum + part, 0);
    let at = x;
    field.ticks = cell.ticks.map((value, i) => {
      const tick = { id: `${cell.name}_${i}`, value, x: at, y: y + (BOX_HEIGHT - TICK_SIZE) / 2, width: TICK_SIZE, height: TICK_SIZE };
      at += (width * share[i]) / all;
      return tick;
    });
  } else if (cell.digits) {
    let at = x;
    const parts = Array.isArray(cell.digits) ? cell.digits : [cell.digits];
    field.boxes = parts.map((cells, i) => {
      const box = { id: parts.length > 1 ? `${cell.name}_${i}` : cell.name, x: at, y, width: cells * DIGIT_WIDTH, height: BOX_HEIGHT, cells };
      at += box.width + 12;
      return box;
    });
  } else {
    field.boxes = [{ id: cell.name, x, y, width, height: BOX_HEIGHT }];
  }
  return field;
}

function build() {
  const fields: PlacedField[] = [];
  const headings: PlacedText[] = [];
  const notes: PlacedText[] = [];
  FORM_PAGES.forEach((sections, page) => {
    let y = page === 0 ? FIRST_PAGE_TOP : NEXT_PAGE_TOP;
    for (const section of sections) {
      headings.push({ page, x: MARGIN, y: y + 11, text: section.title });
      if (section.note) notes.push({ page, x: PAGE.width - MARGIN, y: y + 11, text: section.note });
      y += HEAD;
      for (const row of section.rows) {
        row.forEach((cell, i) => fields.push(place(cell, page, MARGIN + i * (HALF + GAP), y)));
        y += ROW;
      }
      y += 3;
    }
  });
  const page = FORM_PAGES.length;
  headings.push({ page, x: MARGIN, y: NEXT_PAGE_TOP + 11, text: "8. Papers to hand in" });
  const top = NEXT_PAGE_TOP + HEAD;
  fields.push({
    name: "papers", label: "Tick the papers you are giving with this form. The office checks them against the originals.", many: true,
    page, at: { x: MARGIN, y: top + LABEL_SIZE }, boxes: [],
    ticks: PAPERS.map(([value], i) => ({ id: `papers_${i}`, value, x: MARGIN, y: top + 18 + i * 20, width: TICK_SIZE, height: TICK_SIZE })),
  });
  const last = top + 18 + PAPERS.length * 20 + 10;
  headings.push({ page, x: MARGIN, y: last + 11, text: "9. Declaration" });
  const signature = last + 190;
  fields.push(
    { name: "signedBy", label: "Name of the parent or guardian", page, at: { x: MARGIN, y: signature }, boxes: [{ id: "signedBy", x: MARGIN, y: signature + 5, width: HALF, height: BOX_HEIGHT }], ticks: [] },
    { name: "signedOn", label: "Date signed", page, at: { x: MARGIN + HALF + GAP, y: signature }, boxes: [{ id: "signedOn", x: MARGIN + HALF + GAP, y: signature + 5, width: HALF, height: BOX_HEIGHT }], ticks: [] },
  );
  return { fields, headings, notes, pages: page + 1, declarationTop: last + HEAD, signatureBottom: signature + 5 + BOX_HEIGHT };
}

export const FORM = build();
export const formField = (name: string) => FORM.fields.find((field) => field.name === name);
