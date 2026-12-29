import {
  FORMER_SECTIONS, matchBloodGroup, matchGender, parseFormDate, parseIdentityMark,
  readAdmissionForm, splitList, tidyCapitals, toEnrolmentAnswers, type PageText,
} from "@/lib/admission-form";
import { sanitizeExtracted } from "@/lib/scan-document";

const LISTS = {
  categories: [{ id: 1, name: "General" }, { id: 2, name: "OBC" }],
  motherTongues: ["Tamil", "Telugu", "Urdu", "Other"],
  states: ["Telangana", "Tamil Nadu"],
};

/** The form as a saved PDF lays it out: label and hint on the left, answer on the right. */
function page(answers: Record<string, string>): PageText[] {
  let y = 800;
  const items: PageText[] = [{ str: "For Date of Birth use DD / MM / YYYY. Email or WhatsApp the saved PDF.", x: 60, y: 820 }];
  for (const field of FORMER_SECTIONS.flatMap((s) => s.fields)) {
    items.push({ str: field.label, x: 45, y });
    if (field.hint) items.push({ str: field.hint, x: 45, y: y - 9 });
    items.push({ str: answers[field.name] ?? (field.hint || "Type here…"), x: 230, y: y - 6 });
    y -= 28;
  }
  return items;
}

describe("reading the former admission form back", () => {
  it("takes each answer from its own row, not from the instructions", () => {
    const read = readAdmissionForm([page({ firstName: "MEERA", dateOfBirth: "14 / 03 / 2018", email: "home@example.com", heightCm: "118", doctorName: "DR RAO" })])!;
    expect(read).toMatchObject({ firstName: "MEERA", dateOfBirth: "14 / 03 / 2018", email: "home@example.com", heightCm: "118", doctorName: "DR RAO" });
  });
  it("leaves empty boxes and NA empty", () => {
    const read = readAdmissionForm([page({ firstName: "MEERA", allergies: "NONE", udidNumber: "N/A" })])!;
    expect([read.lastName, read.gender, read.allergies, read.udidNumber, read.city]).toEqual(["", "", "", "", ""]);
  });
  it("uses either Aadhaar box", () => {
    expect(readAdmissionForm([page({ studentAadhaar: "1111 2222 3333" })])!.aadhaarNo).toBe("1111 2222 3333");
  });
  it("is not fooled by another document", () => {
    expect(readAdmissionForm([[{ str: "City", x: 45, y: 10 }, { str: "Pune", x: 230, y: 10 }]])).toBeNull();
  });
});

describe("turning answers into enrolment values", () => {
  it("reads day-first dates and refuses anything else", () => {
    expect(["14 / 03 / 2018", "14-3-2018", "14032018", "14 Mar 2018", "2018-03-14"].map(parseFormDate)).toEqual(Array(5).fill("2018-03-14"));
    expect(["use", "31/02/2018", "", "14/13/2018"].map(parseFormDate)).toEqual(["", "", "", ""]);
  });
  it("matches lists whatever the capitals", () => {
    expect([matchGender("FEMALE"), matchGender("boy"), matchGender("MALE / FEMALE / OTHER")]).toEqual(["female", "male", ""]);
    expect([matchBloodGroup("b +"), matchBloodGroup("O positive"), matchBloodGroup("unknown")]).toEqual(["B+", "O+", ""]);
    const { answers } = toEnrolmentAnswers({ religion: "ISLAM", motherTongue: "KONYAK", nationality: "INDIAN", stateName: "TAMIL NADU", casteCategory: "GENERAL", guardianRelation: "STEP FATHER" }, LISTS);
    expect(answers).toMatchObject({ religion: "Muslim", motherTongue: "Other", otherMotherTongue: "Konyak", nationality: "Indian", stateName: "Tamil Nadu", categoryId: "1", guardians: [{ relation: "Other", main: true }] });
  });
  it("tidies capitals but keeps mixed case", () => {
    expect([tidyCapitals("RANGA REDDY"), tidyCapitals("McDonald"), tidyCapitals("D'SOUZA")]).toEqual(["Ranga Reddy", "McDonald", "D'Souza"]);
    expect(splitList("ASTHMA, dust and none")).toEqual(["Asthma", "Dust"]);
    expect(parseIdentityMark("MOLE ON RIGHT CHEEK")).toEqual({ description: "Mole", location: "Right cheek" });
  });
  it("names what it could not use instead of saving it", () => {
    const { answers, unusable } = toEnrolmentAnswers({ dateOfBirth: "use", pen: "PENTEST0001", phone: "12345", aadhaarNo: "NA", firstName: "MEERA" }, LISTS);
    expect(answers).toEqual({ firstName: "Meera" });
    expect(unusable).toHaveLength(3);
  });
  it("does not guess a disability", () => {
    const of = (disabilityType: string) => toEnrolmentAnswers({ disabilityType }, LISTS).answers;
    expect(of("HEARING IMPAIRED").disabilityTypes).toEqual(["Hearing Impairment"]);
    expect(of("Multiple sclerosis")).toMatchObject({ disabilityTypes: ["Other / not listed"], otherDisabilityText: "Multiple sclerosis" });
    expect(of("NA").disabilityTypes).toBeUndefined();
  });
});

describe("who the parents are", () => {
  const read = { fatherName: "RAVI RAO", fatherPhone: "9000000012", motherName: "SITA RAO", motherPhone: "90000", motherEmail: "Sita@Example.com", mainContact: "Mother" };
  it("keeps both, and calls the one the form names first", () => {
    const { answers, unusable } = toEnrolmentAnswers(read, LISTS);
    expect(answers.guardians).toEqual([
      expect.objectContaining({ fullName: "Ravi Rao", relation: "Father", phone: "9000000012", main: false }),
      expect.objectContaining({ fullName: "Sita Rao", relation: "Mother", phone: undefined, email: "sita@example.com", main: true }),
    ]);
    expect(unusable).toEqual(["Mother's mobile number (“90000”)"]);
  });
  it("has one main contact even when the form names nobody, or someone not written down", () => {
    for (const mainContact of ["", "Guardian"]) expect(toEnrolmentAnswers({ ...read, mainContact }, LISTS).answers.guardians!.map((p) => p.main)).toEqual([true, false]);
  });
});

describe("the class wanted", () => {
  const classes = [{ id: 1, name: "LKG" }, { id: 2, name: "Grade 1" }, { id: 3, name: "Grade 10" }];
  const wanted = (classApplied: string) => toEnrolmentAnswers({ classApplied }, { ...LISTS, classes });
  it("is found however it is written", () => {
    expect(["L.K.G", "CLASS 1", "1st", "Grade 10"].map((v) => wanted(v).answers.classId)).toEqual(["1", "2", "2", "3"]);
  });
  it("is left to the office when the school has no such class", () => {
    expect(wanted("Grade 11")).toMatchObject({ answers: {}, unusable: ["Class wanted (“Grade 11”)"] });
  });
});

describe("checking a scanned number", () => {
  it("reads a mobile number however it is spaced", () => {
    expect(["+91 98765 43210", "+919876543210", "098765-43210", "9876543210", "Ph 9876543210 home"].map((v) => sanitizeExtracted(v, "phone"))).toEqual(Array(5).fill("9876543210"));
    expect(sanitizeExtracted("12345", "phone")).toBe("");
  });
  it("reads a pincode with a gap", () => {
    expect([sanitizeExtracted("682 001", "pincode"), sanitizeExtracted("682001", "pincode")]).toEqual(["682001", "682001"]);
  });
});
