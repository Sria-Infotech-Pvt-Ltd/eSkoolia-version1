"use client";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { formLabel, NOT_KEPT_FIELDS } from "@/lib/admission-form";
import { PAPERS } from "@/lib/admission-form-layout";
import { readAadhaarQr } from "@/lib/aadhaar-qr";
import { fromAadhaar, readDocument, sanitizeExtracted, ScanError, type FieldGroup, type ScanResult } from "@/lib/scan-document";
import { AadhaarQrInput } from "./AadhaarQrInput";

export type { FieldGroup } from "@/lib/scan-document";

export const STUDENT_FIELD_GROUPS: FieldGroup[] = [
  {
    section: "Section A — Student Identity",
    fields: [
      { key: "classApplied", label: "Class Wanted",  required: false, formOnly: true },
      { key: "firstName",    label: "First Name",    required: true,  hint: "As per birth certificate", aliases: ["GIVEN NAME"] },
      { key: "lastName",     label: "Last Name",     required: true,  aliases: ["SURNAME"] },
      { key: "dateOfBirth",  label: "Date of Birth", required: true,  hint: "DD / MM / YYYY", type: "text", aliases: ["DOB", "D.O.B"], extractAs: "date" },
      { key: "gender",       label: "Gender",        required: true,  hint: "MALE / FEMALE / OTHER", aliases: ["SEX"] },
      { key: "bloodGroup",   label: "Blood Group",   required: false, hint: "e.g. A+", aliases: ["BLOOD TYPE"] },
      { key: "religion",     label: "Religion",      required: false },
      { key: "nationality",  label: "Nationality",   required: false },
      { key: "motherTongue", label: "Mother Tongue", required: false },
    ],
  },
  {
    section: "Section B — Contact & Address",
    fields: [
      { key: "phone",       label: "Mobile Phone",  required: true,  hint: "10-digit", aliases: ["MOBILE", "PHONE"], extractAs: "phone" },
      { key: "email",       label: "Email",         required: false, extractAs: "email" },
      { key: "addressLine", label: "Address Line",  required: true,  aliases: ["ADDRESS"] },
      { key: "city",        label: "City",          required: true,  aliases: ["TOWN"] },
      { key: "district",    label: "District",      required: true  },
      { key: "stateName",   label: "State",         required: true  },
      { key: "pincode",     label: "Pincode",       required: true,  hint: "6-digit", aliases: ["PIN CODE", "POSTAL CODE"], extractAs: "pincode" },
    ],
  },
  {
    section: "Section C — Parent / Guardian",
    fields: [
      { key: "fatherName",         label: "Father's Name",        required: false, oneOf: "a parent's name", formOnly: true },
      { key: "fatherPhone",        label: "Father's Mobile",      required: false, oneOf: "a parent's mobile number", hint: "10-digit", extractAs: "phone", formOnly: true },
      { key: "fatherEmail",        label: "Father's Email",       required: false, extractAs: "email", formOnly: true },
      { key: "fatherOccupation",   label: "Father's Occupation",  required: false, formOnly: true },
      { key: "motherName",         label: "Mother's Name",        required: false, oneOf: "a parent's name", formOnly: true },
      { key: "motherPhone",        label: "Mother's Mobile",      required: false, oneOf: "a parent's mobile number", hint: "10-digit", extractAs: "phone", formOnly: true },
      { key: "motherEmail",        label: "Mother's Email",       required: false, extractAs: "email", formOnly: true },
      { key: "motherOccupation",   label: "Mother's Occupation",  required: false, formOnly: true },
      { key: "guardianName",       label: "Guardian Full Name",   required: false, oneOf: "a parent's name", aliases: ["GUARDIAN NAME", "FATHER", "MOTHER"] },
      { key: "guardianRelation",   label: "Relationship",         required: false, hint: "Father / Mother / Guardian" },
      { key: "guardianPhone",      label: "Guardian Mobile",      required: false, oneOf: "a parent's mobile number", hint: "10-digit", aliases: ["GUARDIAN PHONE"], extractAs: "phone" },
      { key: "guardianEmail",      label: "Guardian Email",       required: false, extractAs: "email" },
      { key: "guardianOccupation", label: "Guardian Occupation",  required: false },
      { key: "mainContact",        label: "Who to Call First",    required: false, hint: "Father / Mother / Guardian", formOnly: true },
      { key: "previousSchool",     label: "Previous School Name", required: false, aliases: ["PREVIOUS SCHOOL"] },
    ],
  },
  {
    section: "Section D — Government Identity",
    fields: [
      { key: "aadhaarNo", label: "Aadhaar Number", required: false, hint: "12 digits", aliases: ["AADHAR", "UID"], extractAs: "aadhaar" },
      { key: "pen",           label: "PEN",            required: false, hint: "UDISE Student ID", aliases: ["PEN (UDISE STUDENT ID)"], formOnly: true },
      { key: "abcId",         label: "ABC ID",         required: false, formOnly: true },
      { key: "casteCategory", label: "Caste Category", required: false, formOnly: true },
    ],
  },
  {
    section: "Section E — Medical Information",
    fields: [
      { key: "medicalConditions",  label: "Known Medical Conditions", required: false, hint: "separate with commas", formOnly: true },
      { key: "allergies",          label: "Known Allergies",          required: false, hint: "separate with commas", formOnly: true },
      { key: "currentMedications", label: "Current Medications",      required: false, formOnly: true },
      { key: "doctorName",         label: "Treating Doctor Name",     required: false, formOnly: true },
    ],
  },
  {
    section: "Section F — Emergency Contact",
    fields: [
      { key: "emergencyContactName",   label: "Emergency Contact Name",   required: false, formOnly: true },
      { key: "emergencyContactMobile", label: "Emergency Contact Mobile", required: false, hint: "10-digit", extractAs: "phone", formOnly: true },
    ],
  },
  {
    section: "Section G — Physical Description",
    fields: [
      { key: "heightCm",      label: "Height (cm)",     required: false, formOnly: true },
      { key: "weightKg",      label: "Weight (kg)",     required: false, formOnly: true },
      { key: "identityMark1", label: "Identity Mark 1", required: false, formOnly: true },
      { key: "identityMark2", label: "Identity Mark 2", required: false, formOnly: true },
    ],
  },
  {
    section: "Section H — Specially Abled",
    fields: [
      { key: "disabilityType",        label: "Disability Type",                 required: false, formOnly: true },
      { key: "udidNumber",            label: "UDID Number",                     required: false, formOnly: true },
      { key: "specialAccommodations", label: "Special Accommodations Required", required: false, formOnly: true },
    ],
  },
];

function requiredKeysOf(fieldGroups: FieldGroup[]): string[] {
  return fieldGroups.flatMap(g => g.fields.filter(f => f.required).map(f => f.key));
}
function fieldLabelMapOf(fieldGroups: FieldGroup[]): Record<string, string> {
  return Object.fromEntries(fieldGroups.flatMap(g => g.fields.map(f => [f.key, f.label])));
}

const SCAN_ERROR_MESSAGES: Record<ScanError["code"], { title: string; detail: string; tip: string }> = {
  file_type: {
    title: "Unsupported file type",
    detail: "Only PDF, JPG, PNG, and WEBP files are accepted.",
    tip: "If the form was filled in Word or Excel, export it as a PDF first (File → Save As → PDF).",
  },
  file_size: {
    title: "File is too large",
    detail: "Maximum file size is 20 MB.",
    tip: "Scan it again at a lower quality (200 dpi is enough), or take a photo of each page instead.",
  },
  pdf_corrupt: {
    title: "PDF could not be opened",
    detail: "The file appears to be corrupted or incomplete.",
    tip: "Try re-saving the PDF (Open in any PDF viewer → File → Print → Save as PDF) and upload again.",
  },
  pdf_protected: {
    title: "PDF is password-protected",
    detail: "This PDF has security restrictions that prevent reading its contents.",
    tip: "Remove the password in Adobe Acrobat or any PDF viewer (usually under Document Properties → Security) and try again.",
  },
  pdf_empty: {
    title: "PDF has no pages",
    detail: "The uploaded PDF appears to be empty.",
    tip: "Verify the file opens correctly in a PDF viewer, then try uploading again.",
  },
  pdf_render: {
    title: "PDF page could not be rendered",
    detail: "The browser could not draw this PDF page for scanning.",
    tip: "Try refreshing the page and uploading again. If the problem persists, export the PDF to a JPG image and upload that instead.",
  },
  ocr_engine: {
    title: "The handwriting could not be read",
    detail: "The part that reads handwriting and print did not start or stopped halfway.",
    tip: "Check the internet connection and try again. A form filled in on a phone or computer is read without it.",
  },
  image_open: {
    title: "The picture could not be opened",
    detail: "This browser cannot show this kind of picture, or the file is damaged.",
    tip: "Take the photo again, or save it as JPG and choose that. iPhone photos in HEIC format open in Safari only.",
  },
  qr_unknown: {
    title: "This is not an Aadhaar QR code",
    detail: "Nothing was filled in. The code is a different kind, or it was only partly read.",
    tip: "Hold the card flat and scan the whole code again. If it still fails, type the details in.",
  },
  no_text: {
    title: "No form fields detected",
    detail: "The file was read but no recognisable form fields were found.",
    tip: "Ensure the uploaded file matches the expected form. For handwritten or scanned forms, check that all text is clearly visible and written in BLOCK LETTERS.",
  },
};

// ─── component ────────────────────────────────────────────────────────────────
interface ScanFillModalProps {
  onClose: () => void;
  /** The checked answers, the papers the parent ticked, and the files they came from. */
  onApply: (results: Record<string, string>, from: { papers: string[]; files: File[] }) => void;
  fieldGroups: FieldGroup[];
  /** The school's own admission form can be among the files. */
  ownForm?: boolean;
  /** What kind of form this is, used in a couple of on-screen hints (default: "admission form"). */
  documentLabel?: string;
}

type Step = "pick" | "scanning" | "review";

const NOTHING_READ: ScanResult = { mode: "typed", fields: {}, unsure: [], pictures: {}, papers: [], missingPages: null, preview: "" };
const PAPER_NAMES = Object.fromEntries(PAPERS.map(([type, name]) => [type, name.replace(/\s*\(.*\)$/, "")]));

export function ScanFillModal({ onClose, onApply, fieldGroups, ownForm = false, documentLabel = "admission form" }: ScanFillModalProps) {
  const REQUIRED_KEYS = useMemo(() => requiredKeysOf(fieldGroups), [fieldGroups]);
  const FIELD_LABEL_MAP = useMemo(() => fieldLabelMapOf(fieldGroups), [fieldGroups]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [step, setStep] = useState<Step>("pick");
  const [read, setRead] = useState<ScanResult>(NOTHING_READ);
  const [previewUrl, setPreviewUrl] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  /** Read with doubt, and not looked at yet. */
  const [toCheck, setToCheck] = useState<string[]>([]);
  const [progress, setProgress] = useState(0);
  const [scanError, setScanError] = useState<ScanError | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [dragging, setDragging] = useState(false);
  const [showMissingPrompt, setShowMissingPrompt] = useState(false);

  const shapeOf = useMemo(() => Object.fromEntries(fieldGroups.flatMap(g => g.fields.map(f => [f.key, f.extractAs]))), [fieldGroups]);
  // Filled in, and in a form enrolment can take: "use" is not a date of birth.
  const given = (key: string) => !!sanitizeExtracted(fields[key] ?? "", shapeOf[key]).trim();
  const oneOf = useMemo(() => {
    const groups: Record<string, string[]> = {};
    for (const f of fieldGroups.flatMap(g => g.fields)) if (f.oneOf) (groups[f.oneOf] ??= []).push(f.key);
    return groups;
  }, [fieldGroups]);
  const missingOneOf = Object.keys(oneOf).filter(name => !oneOf[name].some(given));
  const missingRequired = [...REQUIRED_KEYS.filter(k => !given(k)), ...missingOneOf];
  const nameOf = (key: string) => FIELD_LABEL_MAP[key] ?? key.charAt(0).toUpperCase() + key.slice(1);
  // Something is written, but not what belongs there: 9 digits are no mobile number.
  const wrongShape = Object.keys(shapeOf).filter(k => shapeOf[k] && fields[k]?.trim() && !given(k));
  const checksLeft = [...new Set([...toCheck, ...wrongShape])];
  const fileName = files.length > 1 ? `${files.length} files` : files[0]?.name ?? "";
  const filledCount = Object.keys(shapeOf).filter(k => fields[k]?.trim()).length;
  const notKept = NOT_KEPT_FIELDS.filter(k => fields[k]?.trim());

  const ACCEPTED_TYPES = new Set([
    "application/pdf",
    "image/jpeg", "image/jpg", "image/png", "image/webp", "image/gif",
  ]);
  const MAX_SIZE_MB = 20;

  const problemWith = (file: File): ScanError | null => {
    const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
    const isPdf = file.type === "application/pdf" || ext === "pdf";
    const isImage = file.type.startsWith("image/") || ["jpg","jpeg","png","webp","gif"].includes(ext);

    if (!ACCEPTED_TYPES.has(file.type) && !isPdf && !isImage) {
      return new ScanError("file_type", `Unsupported type: ${file.type || ext}`);
    }
    if (file.size > MAX_SIZE_MB * 1024 * 1024) {
      const sizeMb = (file.size / 1024 / 1024).toFixed(1);
      return new ScanError("file_size", `File is ${sizeMb} MB`);
    }
    return null;
  };

  // A window closed while reading must not come back with an answer.
  const run = useRef(0);
  useEffect(() => () => { run.current = -1; }, []);

  const showRead = (result: ScanResult) => {
    setRead(result);
    setFields(result.fields);
    setToCheck(result.unsure);
    setPreviewUrl(result.preview);
    setStep("review");
  };

  const handleFiles = async (chosen: File[]) => {
    if (chosen.length === 0) return;
    // Photos of one form, in the order they were taken.
    const inOrder = [...chosen].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    const problem = inOrder.map(problemWith).find(Boolean) ?? null;
    setScanError(problem);
    if (problem) return;
    const mine = ++run.current;
    setFiles(inOrder);
    setPreviewUrl("");
    setStep("scanning");
    setProgress(5);
    setShowMissingPrompt(false);
    try {
      const result = await readDocument(inOrder, fieldGroups, ownForm, (percent) => { if (run.current === mine) setProgress(percent); }, (url) => { if (run.current === mine) setPreviewUrl(url); });
      if (run.current === mine) showRead(result);
    } catch (e) {
      console.error(e);
      if (run.current !== mine) return;
      if (e instanceof ScanError) {
        setScanError(e);
      } else {
        setScanError(new ScanError("pdf_corrupt", String(e)));
      }
      setStep("pick");
    }
  };

  const handleQrText = async (text: string) => {
    const card = await readAadhaarQr(text);
    if (!card) { setScanError(new ScanError("qr_unknown", "Not an Aadhaar QR code")); return; }
    setScanError(null);
    setFiles([]);
    setShowMissingPrompt(false);
    showRead({ ...NOTHING_READ, mode: "qr", fields: fromAadhaar(card, fieldGroups) });
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    void handleFiles(Array.from(e.dataTransfer.files ?? []));
  };

  // An Aadhaar card is not the admission form, so it is not handed on as one.
  const apply = () => onApply(fields, { papers: read.papers, files: read.mode === "qr" ? [] : files });

  const handleApply = () => {
    if (missingRequired.length > 0 || checksLeft.length > 0) {
      setShowMissingPrompt(true);
      return;
    }
    apply();
    onClose();
  };

  const handleFillManually = () => {
    // Apply whatever was successfully extracted — admin fills the rest in the enrollment form
    apply();
    onClose();
  };

  const handleScanAgain = () => {
    setShowMissingPrompt(false);
    setStep("pick");
    setFields({});
    setPreviewUrl("");
    setFiles([]);
    setRead(NOTHING_READ);
    setToCheck([]);
  };

  return (
    <div
      style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.6)", zIndex: 10100,
        display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}
      onClick={onClose}
    >
      <div
        style={{ background: "#fff", borderRadius: 16, width: "100%", maxWidth: 1000,
          maxHeight: "92vh", display: "flex", flexDirection: "column",
          boxShadow: "0 32px 80px rgba(0,0,0,0.3)" }}
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div style={{ padding: "18px 24px", borderBottom: "1px solid #e5e7eb",
          background: "linear-gradient(135deg,#1a0540,#3b1d8a)", borderRadius: "16px 16px 0 0",
          display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 18, fontWeight: 700, color: "#fff" }}>
              📷 Scan & Fill — Auto extract from filled form
            </h2>
            <p style={{ margin: "3px 0 0", fontSize: 12, color: "#c4b5fd" }}>
              {step === "pick" && `Scan an Aadhaar QR code, or select a scanned / photographed ${documentLabel}`}
              {step === "scanning" && `Reading "${fileName}"…`}
              {step === "review" && `${filledCount} fields extracted. Review & correct before applying.`}
            </p>
          </div>
          <button type="button" onClick={onClose}
            style={{ background: "rgba(255,255,255,0.15)", border: "none", color: "#fff",
              borderRadius: "50%", width: 32, height: 32, fontSize: 18, cursor: "pointer",
              display: "flex", alignItems: "center", justifyContent: "center" }}>×</button>
        </div>

        {/* Body */}
        <div style={{ flex: 1, overflow: "hidden", display: "flex" }}>

          {/* ── STEP: PICK ── */}
          {step === "pick" && (
            <div style={{ flex: 1, display: "flex", flexDirection: "column",
              alignItems: "center", padding: "24px 40px", overflowY: "auto" }}>
              <AadhaarQrInput onScanned={(text) => void handleQrText(text)} />
              <div
                onDragOver={e => { e.preventDefault(); setDragging(true); }}
                onDragLeave={() => setDragging(false)}
                onDrop={handleDrop}
                style={{ border: `2.5px dashed ${dragging ? "#6c3ce1" : "#d1d5db"}`,
                  borderRadius: 16, padding: "28px 40px", textAlign: "center", width: "100%",
                  maxWidth: 520, background: dragging ? "#f5f3ff" : "#fafafa",
                  transition: "all 0.2s", cursor: "pointer" }}
                onClick={() => fileInputRef.current?.click()}
              >
                <div style={{ fontSize: 52, marginBottom: 12 }}>📄</div>
                <p style={{ fontSize: 17, fontWeight: 700, color: "#111827", marginBottom: 6 }}>
                  Drop the filled form here
                </p>
                <p style={{ fontSize: 13, color: "#6b7280", marginBottom: 20 }}>
                  The PDF the parent sent back, a scan, or a photo of each page. Choose all pages at once.
                </p>
                <button type="button"
                  style={{ padding: "10px 28px", background: "#6c3ce1", color: "#fff",
                    border: "none", borderRadius: 8, fontSize: 14, fontWeight: 600,
                    cursor: "pointer" }}>
                  📁 Choose files
                </button>
                <p style={{ fontSize: 11, color: "#9ca3af", marginTop: 12 }}>
                  For best results: good lighting, all 4 corners visible, text in BLOCK LETTERS
                </p>
              </div>
              {scanError && (() => {
                const info = SCAN_ERROR_MESSAGES[scanError.code];
                return (
                  <div style={{ marginTop: 16, background: "#fef2f2", border: "1.5px solid #fca5a5",
                    borderRadius: 10, padding: "14px 18px", maxWidth: 520, width: "100%" }}>
                    <p style={{ margin: "0 0 4px", fontWeight: 700, fontSize: 13, color: "#dc2626" }}>
                      ⚠ {info.title}
                    </p>
                    <p style={{ margin: "0 0 8px", fontSize: 12.5, color: "#7f1d1d" }}>
                      {info.detail}
                    </p>
                    <p style={{ margin: 0, fontSize: 12, color: "#92400e",
                      background: "#fffbeb", borderRadius: 6, padding: "7px 10px",
                      border: "1px solid #fde68a" }}>
                      💡 {info.tip}
                    </p>
                  </div>
                );
              })()}
              <input ref={fileInputRef} type="file" accept="application/pdf,image/*" multiple
                style={{ display: "none" }}
                onChange={e => { const chosen = Array.from(e.target.files ?? []); e.target.value = ""; void handleFiles(chosen); }} />
            </div>
          )}

          {/* ── STEP: SCANNING ── */}
          {step === "scanning" && (
            <div style={{ flex: 1, display: "flex", flexDirection: "column",
              alignItems: "center", justifyContent: "center", padding: 40 }}>
              <div style={{ textAlign: "center", maxWidth: 440 }}>
                {previewUrl && (
                  <img src={previewUrl} alt="Scanning preview"
                    style={{ maxWidth: "100%", maxHeight: 260, borderRadius: 10,
                      objectFit: "contain", marginBottom: 24, border: "1px solid #e5e7eb",
                      boxShadow: "0 4px 16px rgba(0,0,0,0.1)" }} />
                )}
                <p style={{ fontSize: 16, fontWeight: 700, color: "#111827", marginBottom: 10 }}>
                  🔍 Reading the form…
                </p>
                <div style={{ background: "#e9e4ff", borderRadius: 100, height: 10,
                  width: "100%", overflow: "hidden", marginBottom: 8 }}>
                  <div style={{ background: "#6c3ce1", height: "100%", width: `${progress}%`,
                    transition: "width 0.3s ease", borderRadius: 100 }} />
                </div>
                <p style={{ fontSize: 12, color: "#6b7280" }}>
                  {progress}% —{" "}
                  {progress < 15 ? "Opening the file…" : "Handwriting can take up to a minute. A form filled in on a phone takes seconds."}
                </p>
              </div>
            </div>
          )}

          {/* ── STEP: REVIEW ── */}
          {step === "review" && (
            <div style={{ flex: 1, display: "flex", overflow: "hidden" }}>

              {/* Left — scanned image */}
              <div style={{ width: 360, flexShrink: 0, borderRight: "1px solid #e5e7eb",
                background: "#f8f7ff", display: "flex", flexDirection: "column",
                alignItems: "center", padding: 16, gap: 10, overflowY: "auto" }}>
                <p style={{ fontSize: 11, fontWeight: 600, color: "#6b7280",
                  textTransform: "uppercase", letterSpacing: "0.5px", margin: 0 }}>
                  First page
                </p>
                {previewUrl && <img src={previewUrl} alt="Scanned form"
                  style={{ width: "100%", borderRadius: 8, border: "1px solid #e5e7eb",
                    objectFit: "contain", boxShadow: "0 2px 12px rgba(0,0,0,0.08)" }} />}
                <p style={{ fontSize: 11, color: "#9ca3af", textAlign: "center" }}>
                  {fileName}
                </p>
                <button type="button"
                  onClick={handleScanAgain}
                  style={{ padding: "6px 14px", background: "none", border: "1px solid #d1d5db",
                    borderRadius: 6, fontSize: 12, color: "#6b7280", cursor: "pointer" }}>
                  ↩ {read.mode === "qr" ? "Scan again" : "Choose other files"}
                </button>
              </div>

              {/* Right — editable extracted form */}
              <div style={{ flex: 1, overflowY: "auto", padding: "16px 24px" }}>
                <p style={{ fontSize: 13, color: "#6b7280", marginBottom: 16 }}>
                  {read.mode === "qr"
                    ? <><strong style={{ color: "#059669" }}>✓ Aadhaar QR code</strong> — {filledCount} fields read from the card. Check how the name is split and who the guardian is.</>
                    : read.mode === "typed"
                    ? <><strong style={{ color: "#059669" }}>✓ Filled in on a screen</strong> — {filledCount} answers, exactly as they were typed.</>
                    : <><strong style={{ color: "#d97706" }}>Read from handwriting or print</strong> — {filledCount} answers. Compare each one with the picture above its box.</>
                  }
                </p>
                {checksLeft.length > 0 && (
                  <p role="status" style={{ fontSize: 12.5, color: "#92400e", background: "#fffbeb", border: "1px solid #fde68a", borderRadius: 8, padding: "9px 12px", margin: "0 0 14px" }}>
                    <strong>{checksLeft.length} to check.</strong> The yellow boxes were hard to read. Correct them, or press “It is right”.
                  </p>
                )}
                {!!read.missingPages?.length && (
                  <p role="alert" style={{ fontSize: 12.5, color: "#b91c1c", background: "#fef2f2", border: "1px solid #fecaca", borderRadius: 8, padding: "9px 12px", margin: "0 0 14px" }}>
                    <strong>Page {read.missingPages.join(" and ")} of the form {read.missingPages.length > 1 ? "were" : "was"} not found.</strong> Choose the files again with every page, or type the rest yourself.
                  </p>
                )}
                {read.papers.length > 0 && (
                  <p style={{ fontSize: 12.5, color: "#374151", background: "#f5f3ff", border: "1px solid #ddd6fe", borderRadius: 8, padding: "9px 12px", margin: "0 0 14px" }}>
                    <strong>Papers the parent ticked:</strong> {read.papers.map(type => PAPER_NAMES[type] ?? type).join(", ")}.
                  </p>
                )}

                {fieldGroups.map(group => (
                  <div key={group.section} style={{ marginBottom: 20 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
                      <div style={{ flex: 1, height: 1, background: "#e5e7eb" }} />
                      <span style={{ fontSize: 11, fontWeight: 700, color: "#6c3ce1",
                        textTransform: "uppercase", letterSpacing: "0.8px", whiteSpace: "nowrap",
                        padding: "0 8px" }}>{group.section}</span>
                      <div style={{ flex: 1, height: 1, background: "#e5e7eb" }} />
                    </div>
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "10px 16px" }}>
                      {group.fields.map(f => {
                        const val = fields[f.key] ?? "";
                        const isEmpty = !val.trim();
                        const isMissingRequired = isEmpty && (f.required || (!!f.oneOf && missingOneOf.includes(f.oneOf)));
                        const doubtful = checksLeft.includes(f.key);
                        const settled = () => setToCheck(prev => prev.filter(k => k !== f.key));
                        return (
                          <div key={f.key}
                            style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                            <label htmlFor={`scan-${f.key}`} style={{ fontSize: 11, fontWeight: 600,
                              color: isMissingRequired ? "#dc2626" : "#374151",
                              display: "flex", alignItems: "center", gap: 4 }}>
                              {f.label}
                              {f.required && <span style={{ color: "#dc2626" }}>*</span>}
                              {f.hint && <span style={{ fontWeight: 400, color: "#9ca3af" }}>— {f.hint}</span>}
                            </label>
                            {read.pictures[f.key] && (
                              <img src={read.pictures[f.key]} alt={`What the form says for ${f.label}`}
                                style={{ maxWidth: "100%", maxHeight: 54, objectFit: "contain", objectPosition: "left", alignSelf: "flex-start", border: "1px solid #e5e7eb", borderRadius: 4 }} />
                            )}
                            <input
                              id={`scan-${f.key}`}
                              type={f.type || "text"}
                              value={val}
                              placeholder={isMissingRequired ? "⚠ Required — fill manually" : isEmpty ? "Left empty" : ""}
                              onChange={e => { setFields(prev => ({ ...prev, [f.key]: e.target.value })); settled(); }}
                              style={{
                                padding: "7px 10px",
                                border: `1.5px solid ${doubtful ? "#f59e0b" : isMissingRequired ? "#fca5a5" : val.trim() ? "#a7f3d0" : "#e5e7eb"}`,
                                borderRadius: 6,
                                fontSize: 13,
                                fontFamily: "'Courier New', monospace",
                                fontWeight: 600,
                                color: "#111827",
                                background: doubtful ? "#fffbeb" : isMissingRequired ? "#fff5f5" : val.trim() ? "#f0fdf4" : "#fff",
                                outline: "none",
                                width: "100%",
                                boxSizing: "border-box",
                              }}
                            />
                            {wrongShape.includes(f.key)
                              ? <span style={{ fontSize: 11, color: "#b45309" }}>This is not complete{f.hint ? ` (${f.hint})` : ""}. It will be left out as it is.</span>
                              : doubtful && (
                                <button type="button" onClick={settled}
                                  style={{ alignSelf: "flex-start", padding: "2px 8px", fontSize: 11, fontWeight: 600, color: "#92400e", background: "#fef3c7", border: "1px solid #fcd34d", borderRadius: 6, cursor: "pointer" }}>
                                  {isEmpty ? "It is empty" : "It is right"}
                                </button>
                              )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}

                {/* Missing fields summary — compact inline indicator only; prompt appears on Apply */}
                {missingRequired.length > 0 && !showMissingPrompt && (
                  <div style={{ marginTop: 8, background: "#fff5f5", border: "1px solid #fecaca",
                    borderRadius: 8, padding: "10px 14px", display: "flex", alignItems: "flex-start", gap: 10 }}>
                    <span style={{ fontSize: 18, lineHeight: 1 }}>⚠</span>
                    <div style={{ flex: 1 }}>
                      <p style={{ fontSize: 12, fontWeight: 700, color: "#dc2626", margin: "0 0 5px" }}>
                        {missingRequired.length} required answer{missingRequired.length > 1 ? "s" : ""} not found on the form:
                      </p>
                      <div style={{ display: "flex", flexWrap: "wrap", gap: 5, marginBottom: 6 }}>
                        {missingRequired.map(k => (
                          <span key={k} style={{ background: "#fee2e2", color: "#b91c1c",
                            padding: "2px 9px", borderRadius: 12, fontSize: 11, fontWeight: 600 }}>
                            {nameOf(k)}
                          </span>
                        ))}
                      </div>
                      <p style={{ fontSize: 11, color: "#6b7280", margin: 0 }}>
                        Click <strong>Apply to form</strong> below — you&apos;ll be asked whether to scan again or fill them manually.
                      </p>
                    </div>
                  </div>
                )}

                {notKept.length > 0 && (
                  <div style={{ marginBottom: 12, background: "#fffbeb", border: "1px solid #fde68a",
                    borderRadius: 8, padding: "10px 14px", color: "#92400e", fontSize: 12, lineHeight: 1.7 }}>
                    <strong>Also written on the form, but enrolment has no box for it — please note it down:</strong>
                    {notKept.map(k => <div key={k}>{formLabel(k)}: <strong>{fields[k]}</strong></div>)}
                  </div>
                )}

                {filledCount === 0 && (
                  <div style={{ background: "#fffbeb", border: "1px solid #fde68a", borderRadius: 8,
                    padding: "14px 16px", color: "#92400e", fontSize: 13 }}>
                    <p style={{ margin: "0 0 8px", fontWeight: 700 }}>⚠ No fields could be extracted</p>
                    {read.mode === "typed" ? (
                      <>
                        <p style={{ margin: "0 0 6px" }}>The PDF text layer was read but no form fields were recognised. This can happen if:</p>
                        <ul style={{ margin: "0 0 8px", paddingLeft: 18, lineHeight: 1.8 }}>
                          <li>The uploaded file is not the expected {documentLabel}</li>
                          <li>The form labels are in a language or format the extractor doesn&apos;t recognise</li>
                        </ul>
                        <p style={{ margin: 0 }}>💡 Check that this is the filled {documentLabel} and not another file.</p>
                      </>
                    ) : (
                      <>
                        <p style={{ margin: "0 0 6px" }}>The image was scanned but no text was recognised. Common causes:</p>
                        <ul style={{ margin: "0 0 8px", paddingLeft: 18, lineHeight: 1.8 }}>
                          <li>Image is blurry, too dark, or has shadows / glare</li>
                          <li>Form is not filled — text fields are blank</li>
                          <li>Handwriting is too faint or not in BLOCK LETTERS</li>
                        </ul>
                        <p style={{ margin: 0 }}>💡 Retake the photo in good natural light with all 4 corners of the form visible.</p>
                      </>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        {step === "review" && (
          <div style={{ flexShrink: 0, borderTop: "1px solid #e5e7eb", borderRadius: "0 0 16px 16px", overflow: "hidden" }}>

            {/* ── Missing fields decision prompt ── */}
            {showMissingPrompt && (
              <div style={{ background: "linear-gradient(135deg,#1a0540,#3b1d8a)", padding: "20px 28px" }}>
                <div style={{ display: "flex", alignItems: "flex-start", gap: 16, marginBottom: 18 }}>
                  <div style={{ fontSize: 28, lineHeight: 1, flexShrink: 0 }}>🔍</div>
                  <div>
                    <p style={{ margin: "0 0 4px", fontWeight: 700, fontSize: 14, color: "#fff" }}>
                      {[missingRequired.length > 0 && `${missingRequired.length} required answer${missingRequired.length > 1 ? "s are" : " is"} missing`,
                        checksLeft.length > 0 && `${checksLeft.length} hard to read and not checked yet`].filter(Boolean).join(", ")}
                    </p>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 5, marginBottom: 8 }}>
                      {[...missingRequired, ...checksLeft.filter(k => !missingRequired.includes(k))].map(k => (
                        <span key={k} style={{ background: "rgba(254,202,202,0.25)", color: "#fca5a5",
                          border: "1px solid rgba(254,202,202,0.4)",
                          padding: "2px 9px", borderRadius: 12, fontSize: 11, fontWeight: 600 }}>
                          {nameOf(k)}
                        </span>
                      ))}
                    </div>
                    <p style={{ margin: 0, fontSize: 12, color: "#c4b5fd" }}>
                      What would you like to do?
                    </p>
                  </div>
                </div>
                <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                  <button type="button" onClick={handleScanAgain}
                    style={{ flex: 1, minWidth: 180, padding: "11px 16px",
                      background: "rgba(255,255,255,0.12)", border: "1.5px solid rgba(255,255,255,0.3)",
                      borderRadius: 9, fontSize: 13, fontWeight: 600, cursor: "pointer", color: "#fff",
                      display: "flex", alignItems: "center", justifyContent: "center", gap: 7 }}>
                    <span style={{ fontSize: 16 }}>🔄</span>
                    <span>
                      <span style={{ display: "block" }}>Scan again</span>
                      <span style={{ fontSize: 11, fontWeight: 400, opacity: 0.75 }}>Upload a clearer version of the form</span>
                    </span>
                  </button>
                  <button type="button" onClick={handleFillManually}
                    style={{ flex: 1, minWidth: 180, padding: "11px 16px",
                      background: "#10b981", border: "none",
                      borderRadius: 9, fontSize: 13, fontWeight: 700, cursor: "pointer", color: "#fff",
                      display: "flex", alignItems: "center", justifyContent: "center", gap: 7 }}>
                    <span style={{ fontSize: 16 }}>✏️</span>
                    <span>
                      <span style={{ display: "block" }}>Apply &amp; fill manually</span>
                      <span style={{ fontSize: 11, fontWeight: 400, opacity: 0.85 }}>
                        Put {filledCount} answer{filledCount !== 1 ? "s" : ""} in as they are · complete the rest in the form
                      </span>
                    </span>
                  </button>
                  <button type="button" onClick={() => setShowMissingPrompt(false)}
                    style={{ padding: "11px 14px", background: "none",
                      border: "1.5px solid rgba(255,255,255,0.2)", borderRadius: 9,
                      fontSize: 12, cursor: "pointer", color: "rgba(255,255,255,0.6)" }}>
                    ← Back to check
                  </button>
                </div>
              </div>
            )}

            {/* ── Normal footer ── */}
            {!showMissingPrompt && (
              <div style={{ padding: "14px 24px", background: "#f9fafb",
                display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
                <span style={{ fontSize: 12, color: "#6b7280" }}>
                  <strong style={{ color: "#111827" }}>{filledCount}</strong> fields filled &nbsp;·&nbsp;
                  <strong style={{ color: missingRequired.length > 0 ? "#dc2626" : "#10b981" }}>
                    {missingRequired.length}</strong> required still empty
                  {checksLeft.length > 0 && <> &nbsp;·&nbsp; <strong style={{ color: "#b45309" }}>{checksLeft.length}</strong> to check</>}
                </span>
                <div style={{ display: "flex", gap: 10 }}>
                  <button type="button" onClick={onClose}
                    style={{ padding: "9px 18px", background: "#fff", border: "1px solid #d1d5db",
                      borderRadius: 8, fontSize: 13, fontWeight: 500, cursor: "pointer", color: "#374151" }}>
                    Cancel
                  </button>
                  <button type="button" onClick={handleApply}
                    style={{ padding: "9px 22px",
                      background: missingRequired.length + checksLeft.length === 0 ? "#10b981" : "#6c3ce1",
                      color: "#fff", border: "none", borderRadius: 8, fontSize: 13,
                      fontWeight: 700, cursor: "pointer" }}>
                    {missingRequired.length + checksLeft.length === 0
                      ? `✓ Apply all ${filledCount} fields to form`
                      : `Apply to form →`}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
