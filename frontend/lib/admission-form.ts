/**
 * What parents write on an admission form, turned into values enrolment accepts.
 * Also reads the school's former form, which parents may still send in; the
 * present one is drawn and read from `admission-form-layout.ts`.
 */
import { formField } from "@/lib/admission-form-layout";

export interface AdmissionFormField { label: string; name: string; hint: string }

/** The boxes of the former form. */
export const FORMER_SECTIONS: Array<{ title: string; fields: AdmissionFormField[] }> = [
  { title: "Section A — Student Personal Details", fields: [
    { label: "Student First Name", name: "firstName", hint: "As per Birth Certificate" },
    { label: "Student Last Name", name: "lastName", hint: "" },
    { label: "Date of Birth (DD / MM / YYYY)", name: "dateOfBirth", hint: "" },
    { label: "Gender", name: "gender", hint: "MALE / FEMALE / OTHER" },
    { label: "Blood Group", name: "bloodGroup", hint: "e.g. A+ / B- / O+" },
    { label: "Religion", name: "religion", hint: "" },
    { label: "Nationality", name: "nationality", hint: "" },
    { label: "Mother Tongue", name: "motherTongue", hint: "" },
  ] },
  { title: "Section B — Contact & Address", fields: [
    { label: "Aadhaar Number (student)", name: "aadhaarNo", hint: "12-digit number" },
    { label: "Mobile Phone", name: "phone", hint: "10-digit number" },
    { label: "Email Address", name: "email", hint: "" },
    { label: "Address Line", name: "addressLine", hint: "House No, Street, Area" },
    { label: "City", name: "city", hint: "" },
    { label: "District", name: "district", hint: "" },
    { label: "State", name: "stateName", hint: "" },
    { label: "Pincode", name: "pincode", hint: "6-digit pincode" },
  ] },
  { title: "Section C — Parent / Guardian Details", fields: [
    { label: "Guardian Full Name", name: "guardianName", hint: "Father / Mother / Guardian" },
    { label: "Guardian Relationship", name: "guardianRelation", hint: "e.g. Father, Mother, Guardian" },
    { label: "Guardian Mobile", name: "guardianPhone", hint: "10-digit number" },
    { label: "Guardian Email", name: "guardianEmail", hint: "" },
    { label: "Guardian Aadhaar", name: "guardianAadhaar", hint: "12-digit number" },
    { label: "Guardian Occupation", name: "guardianOccupation", hint: "" },
    { label: "Previous School Name (if any)", name: "previousSchool", hint: "" },
  ] },
  { title: "Section D — Government Identity", fields: [
    { label: "Student Aadhaar Number", name: "studentAadhaar", hint: "12-digit" },
    { label: "PEN (UDISE Student ID)", name: "pen", hint: "11-digit number" },
    { label: "ABC ID", name: "abcId", hint: "12-digit Academic Bank of Credits ID" },
    { label: "Birth Certificate Number", name: "birthCertNo", hint: "As issued by municipal authority" },
    { label: "Caste Category", name: "casteCategory", hint: "GENERAL / OBC / SC / ST / OTHER" },
  ] },
  { title: "Section E — Medical Information", fields: [
    { label: "Known Medical Conditions", name: "medicalConditions", hint: "e.g. Asthma, Diabetes (write NONE if none)" },
    { label: "Known Allergies", name: "allergies", hint: "e.g. Nuts, Penicillin (write NONE if none)" },
    { label: "Current Medications", name: "currentMedications", hint: "Name and dosage (write NONE if none)" },
    { label: "Treating Doctor Name", name: "doctorName", hint: "If any" },
    { label: "Treating Doctor Phone", name: "doctorPhone", hint: "10-digit" },
  ] },
  { title: "Section F — Emergency Contact", fields: [
    { label: "Emergency Contact Name", name: "emergencyContactName", hint: "" },
    { label: "Emergency Contact Relationship", name: "emergencyContactRelation", hint: "e.g. Uncle, Aunt, Family Friend" },
    { label: "Emergency Contact Mobile", name: "emergencyContactMobile", hint: "10-digit" },
  ] },
  { title: "Section G — Physical Description (Identity Marks)", fields: [
    { label: "Height (cm)", name: "heightCm", hint: "Approximate" },
    { label: "Weight (kg)", name: "weightKg", hint: "Approximate" },
    { label: "Identity Mark 1", name: "identityMark1", hint: "e.g. Mole on right cheek" },
    { label: "Identity Mark 2", name: "identityMark2", hint: "If any" },
  ] },
  { title: "Section H — Specially Abled (if applicable)", fields: [
    { label: "Disability Type", name: "disabilityType", hint: "Write NA if not applicable" },
    { label: "UDID Number", name: "udidNumber", hint: "Unique Disability ID (write NA if not applicable)" },
    { label: "Special Accommodations Required", name: "specialAccommodations", hint: "Write NA if not applicable" },
  ] },
];

const EMPTY_BOX_TEXT = "Type here…";

const FIELDS = FORMER_SECTIONS.flatMap((section) => section.fields);

/** On the form, but enrolment has no box to keep them in. Shown to the office instead of being dropped silently. */
export const NOT_KEPT_FIELDS = ["guardianAadhaar", "birthCertNo", "doctorPhone", "emergencyContactRelation"] as const;

export function formLabel(name: string): string {
  return formField(name)?.label ?? FIELDS.find((field) => field.name === name)?.label ?? name;
}

/** Text on a PDF page; x runs left to right and y from the bottom up, in points. */
export interface PageText { str: string; x: number; y: number }

/** Prompts on forms parents downloaded before a prompt was changed. */
const FORMER_HINTS = ["Alphanumeric"];

const squash = (text: string) => text.replace(/\s+/g, " ").trim();

/** "NA", "None", "-" and the like mean the parent has nothing to give. */
export function isNoAnswer(text: string): boolean {
  return /^(n\.?\s*\/?\s*a\.?|none|nil|no|not applicable|[-–—_.\s]*)$/i.test(text.trim());
}

/**
 * Reads the form from a PDF that has its text. Labels stand in the left column
 * and each answer in the right column of the same row, so answers are matched
 * by position: a box left empty stays empty instead of taking its hint or the
 * next label. Returns null when the PDF is not this form.
 */
export function readAdmissionForm(pages: PageText[][]): Record<string, string> | null {
  const answers: Record<string, string> = {};
  let found = 0;
  for (const page of pages) {
    const labels = page.flatMap((item) => {
      const field = FIELDS.find((f) => f.label === squash(item.str));
      return field ? [{ field, x: item.x, y: item.y }] : [];
    });
    found += labels.length;
    for (const { field, x, y } of labels) {
      const row = page.filter((item) => item.x > x + 100 && item.y <= y + 5 && item.y > y - 14 && item.str.trim());
      const answer = squash(row.sort((a, b) => a.x - b.x).map((item) => item.str).join(" "));
      // An empty box prints its grey prompt.
      answers[field.name] = answer === field.hint || answer === EMPTY_BOX_TEXT || FORMER_HINTS.includes(answer) || isNoAnswer(answer) ? "" : answer;
    }
  }
  if (found < 10) return null;
  answers.aadhaarNo = answers.aadhaarNo || answers.studentAadhaar || "";
  delete answers.studentAadhaar;
  return answers;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** Finds a day-first date ("14/03/2018", "14 Mar 2018", also "2018-03-14") and returns it as YYYY-MM-DD, or "". */
export function parseFormDate(text: string): string {
  let day = 0, month = 0, year = 0;
  const iso = text.match(/\b(\d{4})\s*[-/.]\s*(\d{1,2})\s*[-/.]\s*(\d{1,2})\b/);
  const numeric = text.match(/\b(\d{1,2})\s*[-/.\s]\s*(\d{1,2})\s*[-/.\s]\s*(\d{4})\b/) ?? text.match(/\b(\d{2})(\d{2})(\d{4})\b/);
  const named = text.match(/\b(\d{1,2})(?:st|nd|rd|th)?[\s\-/.,]*([a-z]{3,9})[\s\-/.,]*(\d{4})\b/i);
  if (iso) [year, month, day] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  else if (numeric) [day, month, year] = [Number(numeric[1]), Number(numeric[2]), Number(numeric[3])];
  else if (named) [day, month, year] = [Number(named[1]), MONTHS.indexOf(named[2].slice(0, 3).toLowerCase()) + 1, Number(named[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  if (year < 1900 || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return "";
  return date.toISOString().slice(0, 10);
}

/** Text typed all in capitals, as the form asks for by hand, in the usual capitals; anything else as typed. */
export function tidyCapitals(text: string): string {
  const value = squash(text);
  if (value !== value.toUpperCase() && value !== value.toLowerCase()) return value;
  return value.toLowerCase().replace(/(^|[\s\-'./,(])([a-z])/g, (_match, before: string, letter: string) => before + letter.toUpperCase());
}

/** The option that means the same as the typed text, whatever its capitals; "" when there is none. */
export function matchOption(options: readonly string[], text: string): string {
  const wanted = squash(text).toLowerCase();
  if (!wanted) return "";
  return options.find((option) => option.toLowerCase() === wanted) ?? "";
}

export function matchGender(text: string): "male" | "female" | "other" | "" {
  const value = squash(text).toLowerCase();
  if (/^(f|female|girl)$/.test(value)) return "female";
  if (/^(m|male|boy)$/.test(value)) return "male";
  return /^(o|other|others|transgender)$/.test(value) ? "other" : "";
}

export function matchBloodGroup(text: string): string {
  const match = text.toUpperCase().replace(/\s+/g, "").replace(/POSITIVE|\+VE/, "+").replace(/NEGATIVE|-VE/, "-").match(/^(AB|A|B|O)([+-])$/);
  return match ? match[1] + match[2] : "";
}

/** "Asthma, dust; pollen" as separate entries. */
export function splitList(text: string): string[] {
  return text.split(/[,;\n]| and /i).map((part) => tidyCapitals(part)).filter((part) => part && !isNoAnswer(part));
}

/** "Mole on left hand" as what it is and where it is. */
export function parseIdentityMark(text: string): { location: string; description: string } {
  const value = squash(text);
  const match = value.match(/^(.+?)\s+(?:on|near|above|below|under|at)\s+(?:the\s+|his\s+|her\s+)?(.+)$/i);
  const capital = (s: string) => (s === s.toUpperCase() ? s.charAt(0) + s.slice(1).toLowerCase() : s.charAt(0).toUpperCase() + s.slice(1));
  return match ? { description: capital(match[1]), location: capital(match[2]) } : { description: capital(value), location: "Not stated" };
}

export const DISABILITY_TYPES = ["Visual Impairment", "Hearing Impairment", "Locomotor Disability", "Intellectual Disability", "Autism Spectrum", "Learning Disability", "Speech & Language", "Mental Illness", "Multiple Disabilities", "Other / not listed"];
export const ACCOMMODATIONS = ["Scribe / amanuensis for exams", "Extra time in examinations (25%)", "Wheelchair / ramp access", "Sign language interpreter", "Braille / large-print materials", "Assistive technology / software"];
const RELATIONS = ["Father", "Mother", "Guardian", "Grandfather", "Grandmother", "Uncle", "Aunt", "Other"];
const RELIGIONS = ["Hindu", "Muslim", "Christian", "Sikh", "Buddhist", "Jain", "Other"];
const NATIONALITIES = ["Indian", "Nepali", "Bhutanese", "Other"];

export interface ParentAnswers { fullName?: string; relation?: string; phone?: string; email?: string; occupation?: string; main: boolean }

/** "Class 1", "GRADE 1" and "1st" are the same class; so are "L.K.G" and "LKG". */
const classKey = (name: string) => name.toLowerCase().replace(/\b(class|grade|std|standard)\b/g, "").replace(/(\d)(st|nd|rd|th)\b/g, "$1").replace(/[^a-z0-9]/g, "");

export interface EnrolmentAnswers {
  firstName?: string; lastName?: string; dateOfBirth?: string; gender?: string; bloodGroup?: string;
  religion?: string; nationality?: string; otherNationality?: string; motherTongue?: string; otherMotherTongue?: string;
  aadhaarNo?: string; phone?: string; email?: string;
  addressLine?: string; city?: string; district?: string; stateName?: string; pincode?: string;
  classId?: string;
  /** Everyone named on the form; the one the school should call first is `main`. */
  guardians?: ParentAnswers[];
  previousSchool?: string; pen?: string; abcId?: string; categoryId?: string;
  medicalConditions?: string[]; allergies?: string[]; currentMedications?: string; doctorName?: string;
  emergencyContactName?: string; emergencyContactMobile?: string;
  heightCm?: string; weightKg?: string; identityMarks?: Array<{ location: string; description: string }>;
  disabilityTypes?: string[]; otherDisabilityText?: string; udidNumber?: string; accommodations?: string[]; accommodationNotes?: string;
}

/**
 * Turns what was read from an admission form into values enrolment accepts.
 * An answer that cannot be used is left out and named in `unusable`, so the
 * office types it instead of a wrong value reaching the student's record.
 */
export function toEnrolmentAnswers(
  read: Record<string, string>,
  lists: { classes?: Array<{ id: number | string; name: string }>; categories: Array<{ id: number | string; name: string }>; motherTongues: readonly string[]; states: readonly string[] },
): { answers: EnrolmentAnswers; unusable: string[] } {
  const answers: EnrolmentAnswers = {};
  const unusable: string[] = [];
  const text = (name: string) => (isNoAnswer(read[name] ?? "") ? "" : squash(read[name]));
  const use = <T,>(name: string, convert: (value: string) => T | ""): T | undefined => {
    const typed = text(name);
    if (!typed) return undefined;
    const value = convert(typed);
    if (value !== "" && value !== undefined && !(Array.isArray(value) && value.length === 0)) return value as T;
    unusable.push(`${formLabel(name)} (“${typed}”)`);
    return undefined;
  };
  const take = <K extends keyof EnrolmentAnswers>(key: K, name: string, convert: (value: string) => EnrolmentAnswers[K] | "") => {
    const value = use(name, convert);
    if (value !== undefined) answers[key] = value as EnrolmentAnswers[K];
  };
  const personName = (value: string) => tidyCapitals(value.replace(/[^A-Za-z\s'.-]/g, ""));
  const placeName = (value: string) => tidyCapitals(value.replace(/[^A-Za-z\s.-]/g, "")).slice(0, 60);
  const digits = (value: string, length: number) => {
    const only = value.replace(/\D/g, "");
    return only.length === length ? only : "";
  };
  const mobile = (value: string) => {
    const only = value.replace(/\D/g, "").replace(/^(?:91|0)(?=\d{10}$)/, "");
    return /^[6-9]\d{9}$/.test(only) ? only : "";
  };
  const email = (value: string) => {
    const joined = value.replace(/\s/g, "").toLowerCase();
    return /^[^@]+@[^@]+\.[^@.]+$/.test(joined) ? joined : "";
  };
  const measure = (min: number, max: number) => (value: string) => {
    const number = value.match(/\d+(?:\.\d+)?/)?.[0] ?? "";
    return number && Number(number) >= min && Number(number) <= max ? number : "";
  };
  const orOther = (options: readonly string[], value: string) => matchOption(options, value) || "Other";

  take("firstName", "firstName", personName);
  take("lastName", "lastName", personName);
  take("dateOfBirth", "dateOfBirth", parseFormDate);
  take("gender", "gender", matchGender);
  take("bloodGroup", "bloodGroup", matchBloodGroup);
  take("religion", "religion", (v) => orOther(RELIGIONS, v.replace(/^islam$/i, "Muslim").replace(/^(hindu|christian|sikh|buddh|jain)(ism|ity)$/i, (_m, root: string) => (/buddh/i.test(root) ? "Buddhist" : root))));
  take("nationality", "nationality", (v) => orOther(NATIONALITIES, v.replace(/^india$/i, "Indian")));
  if (answers.nationality === "Other" && !/^other$/i.test(text("nationality"))) answers.otherNationality = tidyCapitals(text("nationality"));
  take("motherTongue", "motherTongue", (v) => orOther(lists.motherTongues, v));
  if (answers.motherTongue === "Other" && !/^other$/i.test(text("motherTongue"))) answers.otherMotherTongue = tidyCapitals(text("motherTongue"));
  take("aadhaarNo", "aadhaarNo", (v) => digits(v, 12));
  take("phone", "phone", mobile);
  take("email", "email", email);
  take("addressLine", "addressLine", tidyCapitals);
  take("city", "city", placeName);
  take("district", "district", placeName);
  take("stateName", "stateName", (v) => matchOption(lists.states, v) || placeName(v));
  take("pincode", "pincode", (v) => digits(v, 6));
  take("classId", "classApplied", (v) => {
    const match = (lists.classes ?? []).filter((row) => classKey(row.name) === classKey(v));
    return match.length === 1 ? String(match[0].id) : "";
  });
  const people = (["father", "mother", "guardian"] as const).flatMap((who): ParentAnswers[] => {
    const person = {
      fullName: use(`${who}Name`, personName),
      relation: who === "guardian" ? use("guardianRelation", (v) => orOther(RELATIONS, v)) : who === "father" ? "Father" : "Mother",
      phone: use(`${who}Phone`, mobile),
      email: use(`${who}Email`, email),
      occupation: use(`${who}Occupation`, tidyCapitals),
      main: text("mainContact").toLowerCase() === who,
    };
    const given = person.fullName || person.phone || person.email || (who === "guardian" && person.relation);
    return given ? [person] : [];
  });
  if (people.length > 0) {
    if (!people.some((person) => person.main)) people[0].main = true;
    answers.guardians = people;
  }
  take("previousSchool", "previousSchool", tidyCapitals);
  take("pen", "pen", (v) => digits(v, 11));
  take("abcId", "abcId", (v) => {
    const id = v.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
    return id.length === 12 ? id : "";
  });
  take("categoryId", "casteCategory", (v) => {
    const match = lists.categories.find((row) => row.name.trim().toLowerCase() === v.toLowerCase());
    return match ? String(match.id) : "";
  });
  take("medicalConditions", "medicalConditions", splitList);
  take("allergies", "allergies", splitList);
  take("currentMedications", "currentMedications", (v) => tidyCapitals(v).slice(0, 200));
  take("doctorName", "doctorName", (v) => tidyCapitals(v.replace(/[^A-Za-z\s.,]/g, "")).slice(0, 100));
  take("emergencyContactName", "emergencyContactName", personName);
  take("emergencyContactMobile", "emergencyContactMobile", mobile);
  take("heightCm", "heightCm", measure(30, 250));
  take("weightKg", "weightKg", measure(2, 200));
  const marks = ["identityMark1", "identityMark2"].map(text).filter(Boolean).map(parseIdentityMark);
  if (marks.length > 0) answers.identityMarks = marks;

  const disability = text("disabilityType");
  if (disability) {
    // "Hearing", "hearing impaired" and "Hearing Impairment" are the listed type; "Multiple sclerosis" is not "Multiple Disabilities".
    const kind = disability.toLowerCase().replace(/\s+(impairments?|impaired|disabilit(y|ies)|disabled|spectrum( disorder)?)$/, "");
    const listed = DISABILITY_TYPES.filter((type) => type.toLowerCase() === disability.toLowerCase() || type.toLowerCase().replace(/\s+(impairment|disability|disabilities|spectrum)$/, "") === kind);
    answers.disabilityTypes = listed.length > 0 ? listed : ["Other / not listed"];
    if (listed.length === 0) answers.otherDisabilityText = tidyCapitals(disability).slice(0, 100);
  }
  take("udidNumber", "udidNumber", (v) => v.toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 30));
  const needs = text("specialAccommodations");
  if (needs) {
    const wanted = needs.toLowerCase();
    const listed = ACCOMMODATIONS.filter((option) => option.toLowerCase() === wanted
      || [["scribe", 0], ["extra time", 1], ["wheelchair", 2], ["ramp", 2], ["sign language", 3], ["braille", 4], ["large print", 4], ["large-print", 4]]
        .some(([word, index]) => wanted.includes(String(word)) && ACCOMMODATIONS[Number(index)] === option));
    if (listed.length > 0) answers.accommodations = listed;
    // Kept in the parent's own words too: the ticks above cannot say everything.
    answers.accommodationNotes = `On the admission form: ${tidyCapitals(needs)}`.slice(0, 300);
  }
  return { answers, unusable };
}
