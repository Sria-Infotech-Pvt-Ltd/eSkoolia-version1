"use client";
import { AuthImage } from "@/components/shared/AuthImage";
import React, { useState, useEffect, useRef } from "react";
import { useDocumentBranding } from "@/hooks/useDocumentBranding";
import { apiRequestWithRefreshResponse } from "@/lib/api-auth";
import { fillNames, openPrintWindow } from "@/lib/document-branding";
import { openUploadedFile } from "@/lib/open-uploaded-file";

const DEFAULT_DECLARATION = `I, the undersigned parent / legal guardian of {studentName}, hereby confirm that all information provided in this admission form is accurate and complete to the best of my knowledge. I consent to the school collecting, storing, and using the student's personal data exclusively for educational, administrative, and legally mandated purposes in accordance with the Digital Personal Data Protection Act, 2023. I understand that any withdrawal of consent must be submitted in writing to the school administration.`;

export interface ConsentFormStudent {
  // DB identity
  studentId?: string | number;   // backend PK — needed for document upload
  // Identity (Step 1)
  firstName: string;
  lastName: string;
  middleName?: string;
  admissionNo: string;
  dateOfBirth: string;
  gender?: string;
  bloodGroup?: string;
  photo?: string;
  statusValue?: string;
  motherTongue?: string;
  religion?: string;
  nationality?: string;
  // Academic (Step 2)
  classId: string;
  sectionId: string;
  className: string;
  sectionName: string;
  academicYearName?: string;
  admissionType?: string;
  categoryName?: string;
  streamId?: string;
  previousSchoolName?: string;
  // Contact (Step 3)
  phone?: string;
  email?: string;
  addressLine?: string;
  city?: string;
  district?: string;
  stateName?: string;
  pincode?: string;
  // Guardians (Step 4)
  guardians?: Array<{ full_name: string; relation: string; phone: string; email?: string; occupation?: string; isPrimary?: boolean; }>;
  // APAAR (Step 5)
  pen?: string;
  abcId?: string;
  // Documents (Step 6)
  documents?: {
    birth_certificate?: { status: string; fileName: string; };
    aadhaar_card?: { status: string; fileName: string; };
    medical_information?: { status: string; fileName: string; };
    transfer_certificate?: { status: string; fileName: string; };
    caste_certificate?: { status: string; fileName: string; };
    udid_card?: { status: string; fileName: string; };
  };
  consentChecked?: boolean;
  // Medical (Step 7)
  heightCm?: string;
  weightKg?: string;
  vision?: string;
  medicalConditions?: string[];
  allergies?: string[];
  currentMedications?: string;
  treatingDoctor?: string;
  checkedVaccinations?: string[];
  emergencyName?: string;
  emergencyPhone?: string;
  // Specially abled (Step 8)
  isPwD?: boolean;
  disabilityTypes?: string[];
  disabilityPercent?: number;
  udid?: string;
  accommodations?: string[];
  // Identity marks (Step 9)
  identityMarks?: Array<{ location: string; description: string; }>;
  eyeColour?: string;
  hairColour?: string;
  complexion?: string;
  build?: string;
}

interface ConsentFormProps {
  onClose: () => void;
  student: ConsentFormStudent;
  initialAction?: 'upload-signed' | 'print-pdf' | null;
}

const DOC_LABELS: Record<string, string> = {
  birth_certificate: 'Birth Certificate',
  aadhaar_card: 'Aadhaar Card',
  medical_information: 'Medical Records',
  caste_certificate: 'Caste Certificate',
  udid_card: 'UDID / Disability Certificate',
};

const VAC_LABELS: Record<string, string> = {
  bcg: 'BCG', opv: 'OPV', hepb: 'Hepatitis B', dpt: 'DPT',
  mmr: 'MMR', tdap: 'Tdap booster', hpv: 'HPV',
};

const ACCENT = '#6c3ce1';

function val(v: string | undefined | null): string {
  return v && v.trim() ? v.trim() : '—';
}

export function ConsentForm({ onClose, student, initialAction }: ConsentFormProps) {
  // Header image + declaration text now come from Settings > Document
  // Branding (one central place, shared with every other print/PDF
  // feature) instead of a per-browser localStorage blob — see
  // useDocumentBranding for details.
  const { headerImageDataUrl, declarationText: centralDeclaration, branding, loading: brandingLoading } = useDocumentBranding(
    'student_verification', DEFAULT_DECLARATION
  );
  // A one-off change to the wording, for this printout only.
  const [editedDeclaration, setEditedDeclaration] = useState<string | null>(null);
  const declarationText = editedDeclaration
    ?? fillNames(centralDeclaration, { studentName: `${student.firstName} ${student.lastName}` });
  const [editingDeclaration, setEditingDeclaration] = useState(false);
  // Plain-text school details.
  const schoolBasicInfo = branding.school;
  const modalRef = useRef<HTMLDivElement>(null);
  const signedFormInputRef = useRef<HTMLInputElement>(null);

  // ——— New-window print helper ———
  // Instead of calling window.print() on the current page (which prints the
  // whole React app — sidebar, wizard steps, etc.), we open a blank popup,
  // copy only the modal's HTML plus all existing stylesheets into it, then
  // trigger print on that isolated window and close it.
  const printFormInNewWindow = () => {
    const el = modalRef.current;
    if (!el) { window.print(); return; }

    // Collect every <style> and <link rel=stylesheet> currently active on the page.
    const styleHTML = Array.from(document.querySelectorAll<HTMLElement>('style, link[rel="stylesheet"]'))
      .map(n => n.outerHTML)
      .join('\n');

    const printWin = window.open('', '_blank', 'width=900,height=700,menubar=no,toolbar=no,status=no');
    if (!printWin) { window.print(); return; } // popup blocked — fall back

    // Clone the modal so we can strip toolbar/action buttons before printing
    const clone = el.cloneNode(true) as HTMLElement;
    clone.querySelectorAll<HTMLElement>(
      '.cf-toolbar, .cf-inline-edit-trigger, ' +
      '.cf-inline-actions, .cf-inline-edit-bar, .cf-upload-signed-bar, .no-print'
    ).forEach(n => n.remove());

    openPrintWindow(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8"/>
  <base href="${window.location.origin}/"/>
  <title>Student Verification Form</title>
  ${styleHTML}
  <style>
    @page { size: A4; margin: 14mm 12mm; }
    html, body { margin: 0; padding: 0; background: #fff; }
    .cf-toolbar,
    .cf-inline-edit-trigger, .cf-inline-actions, .cf-inline-edit-bar,
    .cf-upload-signed-bar, .no-print { display: none !important; }
    .cf-modal {
      position: static !important; margin: 0 !important; max-width: 100% !important;
      width: 100% !important; box-shadow: none !important; border-radius: 0 !important;
      overflow: visible !important; max-height: none !important;
    }
    .cf-section { page-break-inside: avoid; break-inside: avoid; }
    table { page-break-inside: auto; }
    tr { page-break-inside: avoid; break-inside: avoid; }
  </style>
</head>
<body>${clone.outerHTML}</body>
</html>`, printWin);
  };

  // ——— Signed consent form upload state ———
  const [uploadStatus, setUploadStatus] = useState<'idle' | 'uploading' | 'done' | 'error'>('idle');
  const [uploadedFileUrl, setUploadedFileUrl] = useState<string>('');
  const [uploadedFileName, setUploadedFileName] = useState<string>('');
  const [uploadError, setUploadError] = useState<string>('');

  // Auto-run an initial action once the school's header and wording are here;
  // running earlier printed forms without them.
  const initialActionDone = useRef(false);
  useEffect(() => {
    if (!initialAction || brandingLoading || initialActionDone.current) return;
    initialActionDone.current = true;
    if (initialAction === 'upload-signed') {
      setTimeout(() => { signedFormInputRef.current?.click(); }, 100);
    } else if (initialAction === 'print-pdf') {
      // Wait a beat so the modal/PDF content fully renders, then trigger native print
      setTimeout(() => { printFormInNewWindow(); }, 400);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialAction, brandingLoading]);

  // A signed copy uploaded earlier is shown as saved, not asked for again.
  useEffect(() => {
    if (!student.studentId) return;
    let active = true;
    apiRequestWithRefreshResponse(`/api/v1/students/documents/?student=${student.studentId}&document_type=consent_form&page_size=1`)
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { results?: Array<{ file_url?: string; original_name?: string }> } | null) => {
        const latest = body?.results?.[0];
        if (!active || !latest) return;
        setUploadedFileUrl(latest.file_url || '');
        setUploadedFileName(latest.original_name || 'Signed form');
        setUploadStatus((s) => (s === 'idle' ? 'done' : s));
      })
      .catch(() => { /* the upload button stays available */ });
    return () => { active = false; };
  }, [student.studentId]);

  const handleSignedFormUpload = async (file: File) => {
    if (!student.studentId) {
      setUploadError('Student must be saved before uploading a signed form.');
      return;
    }
    setUploadStatus('uploading');
    setUploadError('');
    try {
      const formData = new FormData();
      formData.append('student_id', String(student.studentId));
      formData.append('document_type', 'consent_form');
      formData.append('title', `Signed Consent Form — ${student.firstName} ${student.lastName}`);
      formData.append('file', file);

      const res = await apiRequestWithRefreshResponse('/api/v1/students/documents/upload_document/', {
        method: 'POST',
        body: formData,
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error((err as Record<string,string>).error || `Upload failed (${res.status})`);
      }
      const data = await res.json() as { file_url?: string };
      setUploadedFileUrl(data.file_url || '');
      setUploadedFileName(file.name);
      setUploadStatus('done');
    } catch (e: unknown) {
      setUploadError(e instanceof Error ? e.message : 'Upload failed. Please try again.');
      setUploadStatus('error');
    }
  };

  const dobFormatted = student.dateOfBirth
    ? new Date(student.dateOfBirth + "T00:00:00").toLocaleDateString("en-IN", {
        day: "2-digit", month: "long", year: "numeric",
      })
    : "—";

  const generatedOn = new Date().toLocaleDateString("en-IN", {
    day: "2-digit", month: "long", year: "numeric",
  });

  return (
    <div className="cf-backdrop" onClick={(e) => { e.stopPropagation(); onClose(); }}>
      <div ref={modalRef} className="cf-modal consent-form" onClick={(e) => e.stopPropagation()}>
        {/* Non-printed toolbar */}
        <div className="cf-toolbar modal-header">
          <button type="button" className="cf-close-btn" onClick={(e) => { e.stopPropagation(); onClose(); }} aria-label="Close">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><path d="M19 12H5M12 5l-7 7 7 7"/></svg>
            Close
          </button>
          <span className="cf-title">Student Verification Form</span>
          <div className="cf-toolbar-actions">
            <button type="button" className="cf-tb-btn cf-tb-print" disabled={brandingLoading} onClick={() => printFormInNewWindow()} title={brandingLoading ? "Loading the school header" : "Print this form"}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/></svg>
              Print
            </button>
            <button type="button" className="cf-tb-btn cf-tb-pdf" disabled={brandingLoading} onClick={() => printFormInNewWindow()} title={brandingLoading ? "Loading the school header" : "Save as PDF"}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
              Save PDF
            </button>
          </div>
        </div>

        {/* Printable body */}
        <div className="cf-body">
          {/* Generated-on note (print only) */}
          <p className="cf-print-date">Generated on: {generatedOn}</p>

          {/* School header — pulled from Settings > Document Branding, the
              one place every print/PDF feature in the app gets its header
              from. See useDocumentBranding. */}
          {headerImageDataUrl ? (
            <img src={headerImageDataUrl} alt="School header" className="cf-header-img" />
          ) : (
            <div className="cf-header-img-placeholder">
              <span>{brandingLoading ? 'Loading school header…' : schoolBasicInfo.name || 'School'}</span>
            </div>
          )}

          <hr className="cf-divider no-print" />

          <h2 className="cf-form-title">Student Verification Form</h2>
          <p className="cf-form-subtitle">Please verify all details. Contact the school if any information is incorrect.</p>

          {/* Section 1: Student Identity */}
          <div className="cf-section">
            <h3 className="cf-section-heading" style={{ color: ACCENT, borderColor: ACCENT + '33' }}>1. Student Identity</h3>
            <div className="cf-detail-grid">
              {student.photo ? (
                <AuthImage src={student.photo} alt="Student photo" className="cf-student-photo" />
              ) : (
                <div className="cf-photo-placeholder">Photo</div>
              )}
              <table className="cf-table">
                <tbody>
                  <tr><th>Full Name</th><td>{[student.firstName, student.middleName, student.lastName].filter(Boolean).join(' ') || '—'}</td></tr>
                  <tr><th>Admission No.</th><td>{val(student.admissionNo)}</td></tr>
                  <tr><th>Date of Birth</th><td>{dobFormatted}</td></tr>
                  <tr><th>Gender</th><td>{student.gender ? student.gender.charAt(0).toUpperCase() + student.gender.slice(1) : '—'}</td></tr>
                  <tr><th>Blood Group</th><td>{val(student.bloodGroup)}</td></tr>
                  <tr><th>Mother Tongue</th><td>{val(student.motherTongue)}</td></tr>
                  <tr><th>Religion</th><td>{(!student.religion || student.religion === 'Prefer not to say') ? '—' : val(student.religion)}</td></tr>
                  <tr><th>Nationality</th><td>{val(student.nationality)}</td></tr>
                  <tr><th>Status</th><td>{student.statusValue ? student.statusValue.charAt(0).toUpperCase() + student.statusValue.slice(1) : '—'}</td></tr>
                </tbody>
              </table>
            </div>
          </div>

          {/* Section 2: Academic Placement */}
          <div className="cf-section">
            <h3 className="cf-section-heading" style={{ color: ACCENT, borderColor: ACCENT + '33' }}>2. Academic Placement</h3>
            <table className="cf-table">
              <tbody>
                <tr><th>Academic Year</th><td>{val(student.academicYearName)}</td></tr>
                <tr><th>Class &amp; Section</th><td>{student.className || '—'}{student.sectionName ? ` – ${student.sectionName}` : ''}</td></tr>
                <tr><th>Admission Type</th><td>{val(student.admissionType)}</td></tr>
                <tr><th>Category</th><td>{val(student.categoryName)}</td></tr>
                {student.streamId ? <tr><th>Stream</th><td>{student.streamId}</td></tr> : null}
                {student.previousSchoolName ? <tr><th>Previous School</th><td>{student.previousSchoolName}</td></tr> : null}
              </tbody>
            </table>
          </div>

          {/* Section 3: Contact & Address */}
          <div className="cf-section">
            <h3 className="cf-section-heading" style={{ color: ACCENT, borderColor: ACCENT + '33' }}>3. Contact &amp; Address</h3>
            <table className="cf-table">
              <tbody>
                <tr><th>Phone</th><td>{val(student.phone)}</td></tr>
                <tr><th>Email</th><td>{val(student.email)}</td></tr>
                <tr><th>Address</th><td>{val(student.addressLine)}</td></tr>
                <tr><th>City</th><td>{val(student.city)}</td></tr>
                <tr><th>District</th><td>{val(student.district)}</td></tr>
                <tr><th>State</th><td>{val(student.stateName)}</td></tr>
                <tr><th>Pincode</th><td>{val(student.pincode)}</td></tr>
              </tbody>
            </table>
          </div>

          {/* Section 4: Guardians */}
          <div className="cf-section">
            <h3 className="cf-section-heading" style={{ color: ACCENT, borderColor: ACCENT + '33' }}>4. Guardians</h3>
            {student.guardians && student.guardians.length > 0 ? (
              student.guardians.map((g, i) => (
                <div key={i} style={{ marginBottom: 12 }}>
                  {g.isPrimary && <span className="cf-primary-badge">PRIMARY</span>}
                  <table className="cf-table">
                    <tbody>
                      <tr><th>Name</th><td>{val(g.full_name)}</td></tr>
                      <tr><th>Relation</th><td>{val(g.relation)}</td></tr>
                      <tr><th>Phone</th><td>{val(g.phone)}</td></tr>
                      {g.email ? <tr><th>Email</th><td>{g.email}</td></tr> : null}
                      {g.occupation ? <tr><th>Occupation</th><td>{g.occupation}</td></tr> : null}
                    </tbody>
                  </table>
                </div>
              ))
            ) : (
              <p className="cf-empty">No guardian details provided.</p>
            )}
          </div>

          {/* Section 5: Government Identity */}
          <div className="cf-section">
            <h3 className="cf-section-heading" style={{ color: ACCENT, borderColor: ACCENT + '33' }}>5. Government Identity</h3>
            <table className="cf-table">
              <tbody>
                <tr><th>PEN / UDISE+</th><td>{val(student.pen)}</td></tr>
                <tr><th>ABC Portal ID</th><td>{val(student.abcId)}</td></tr>
              </tbody>
            </table>
            <p className="cf-security-note">🔒 The Aadhaar number and APAAR ID are left off this form for privacy.</p>
          </div>

          {/* Section 6: Documents Checklist */}
          <div className="cf-section">
            <h3 className="cf-section-heading" style={{ color: ACCENT, borderColor: ACCENT + '33' }}>6. Documents Checklist</h3>
            {student.documents && Object.keys(student.documents).length > 0 ? (
              <table className="cf-table">
                <tbody>
                  {(Object.entries(student.documents) as Array<[string, { status: string; fileName: string }]>).map(([key, doc]) => (
                    <tr key={key}>
                      <th>{DOC_LABELS[key] || key}</th>
                      <td>
                        <span className={doc.status === 'success' ? 'cf-status-ok' : 'cf-status-pending'}>
                          {doc.status === 'success' ? '✓ Submitted' : '○ Pending'}
                        </span>
                        {doc.status === 'success' && doc.fileName ? ` — ${doc.fileName}` : ''}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="cf-empty">No documents uploaded yet.</p>
            )}
          </div>

          {/* Section 7: Medical & Emergency */}
          <div className="cf-section">
            <h3 className="cf-section-heading" style={{ color: ACCENT, borderColor: ACCENT + '33' }}>7. Medical &amp; Emergency</h3>
            <table className="cf-table">
              <tbody>
                <tr><th>Height</th><td>{student.heightCm ? `${student.heightCm} cm` : '—'}</td></tr>
                <tr><th>Weight</th><td>{student.weightKg ? `${student.weightKg} kg` : '—'}</td></tr>
                <tr><th>Vision</th><td>{val(student.vision)}</td></tr>
                <tr><th>Known Conditions</th><td>{student.medicalConditions?.length ? student.medicalConditions.join(', ') : '—'}</td></tr>
                <tr><th>Allergies</th><td>{student.allergies?.length ? student.allergies.join(', ') : '—'}</td></tr>
                <tr><th>Current Medications</th><td>{val(student.currentMedications)}</td></tr>
                <tr><th>Treating Doctor</th><td>{val(student.treatingDoctor)}</td></tr>
                <tr>
                  <th>Vaccinations</th>
                  <td>{student.checkedVaccinations?.length
                    ? student.checkedVaccinations.map(v => VAC_LABELS[v] || v).join(', ')
                    : '—'}
                  </td>
                </tr>
                <tr><th>Emergency Contact</th><td>{val(student.emergencyName)}</td></tr>
                <tr><th>Emergency Phone</th><td>{val(student.emergencyPhone)}</td></tr>
              </tbody>
            </table>
          </div>
          {/* Section 8: Specially Abled */}
          <div className="cf-section">
            <h3 className="cf-section-heading" style={{ color: ACCENT, borderColor: ACCENT + '33' }}>8. Specially Abled (PwD)</h3>
            <table className="cf-table">
              <tbody>
                <tr><th>PwD Disclosure</th><td>{student.isPwD ? 'Yes — disclosed' : 'Not Disclosed'}</td></tr>
                {student.isPwD && <>
                  <tr><th>Disability Types</th><td>{student.disabilityTypes?.length ? student.disabilityTypes.join(', ') : '—'}</td></tr>
                  <tr><th>Disability %</th><td>{student.disabilityPercent != null ? `${student.disabilityPercent}%` : '—'}</td></tr>
                  <tr><th>UDID No.</th><td>{val(student.udid)}</td></tr>
                  <tr><th>Accommodations</th><td>{student.accommodations?.length ? student.accommodations.join(', ') : '—'}</td></tr>
                </>}
              </tbody>
            </table>
          </div>

          {/* Section 9: Physical Identity Marks */}
          <div className="cf-section">
            <h3 className="cf-section-heading" style={{ color: ACCENT, borderColor: ACCENT + '33' }}>9. Physical Identity Marks</h3>
            <table className="cf-table">
              <tbody>
                <tr><th>Eye Colour</th><td>{val(student.eyeColour)}</td></tr>
                <tr><th>Hair Colour</th><td>{val(student.hairColour)}</td></tr>
                <tr><th>Complexion</th><td>{val(student.complexion)}</td></tr>
                <tr><th>Build</th><td>{val(student.build)}</td></tr>
              </tbody>
            </table>
            {student.identityMarks && student.identityMarks.length > 0 ? (
              <ol className="cf-marks-list">
                {student.identityMarks.map((m, i) => (
                  <li key={i}><strong>{m.location}:</strong> {m.description}</li>
                ))}
              </ol>
            ) : (
              <p className="cf-empty" style={{ marginTop: 8 }}>None recorded.</p>
            )}
          </div>

          {/* Section 10: Declaration — starts from the school's central
              declaration text (Settings > Document Branding) but stays
              editable per-submission here, e.g. for a one-off wording tweak. */}
          <div className="cf-section">
            <h3 className="cf-section-heading" style={{ color: ACCENT, borderColor: ACCENT + '33' }}>
              10. Declaration
              <button
                type="button"
                className="no-print"
                onClick={() => setEditingDeclaration((v) => !v)}
                style={{ marginLeft: 10, fontSize: 11, fontWeight: 600, color: ACCENT, background: 'none', border: 'none', cursor: 'pointer' }}
              >
                {editingDeclaration ? 'Done' : 'Edit'}
              </button>
            </h3>
            {editingDeclaration ? (
              <div style={{ position: 'relative' }}>
                <textarea
                  className="field-input"
                  rows={6}
                  style={{ width: '100%', resize: 'vertical', fontSize: 13, lineHeight: 1.6 }}
                  value={declarationText}
                  onChange={(e) => setEditedDeclaration(e.target.value)}
                />
                <p style={{ fontSize: 11, color: '#9ca3af', marginTop: 4 }}>This changes the wording on this printout only. To change it for every student, use Settings → Document Branding.</p>
              </div>
            ) : (
              <p className="cf-declaration">
                {declarationText}
              </p>
            )}
          </div>

          {/* Signature lines */}
          <div className="cf-signatures">
            <div className="cf-sig-block">
              <div className="cf-sig-line"></div>
              <p className="cf-sig-label">Guardian / Parent Signature</p>
            </div>
            <div className="cf-sig-block">
              <div className="cf-sig-line"></div>
              <p className="cf-sig-label">Principal / Authorised Signatory</p>
            </div>
            <div className="cf-sig-block">
              <div className="cf-sig-line"></div>
              <p className="cf-sig-label">Date</p>
            </div>
          </div>

          {/* ——— Upload Signed Form footer (screen only) ——— */}
          <div className="cf-upload-signed-bar no-print">
            <input
              ref={signedFormInputRef}
              type="file"
              accept="application/pdf,image/*"
              style={{ display: 'none' }}
              onChange={e => {
                const file = e.target.files?.[0];
                if (file) handleSignedFormUpload(file);
                e.target.value = '';
              }}
            />

            <div className="cf-upload-signed-left">
              <div className="cf-upload-signed-icon">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="9" y1="15" x2="15" y2="15"/></svg>
              </div>
              <div>
                <p className="cf-upload-signed-title">Upload signed copy</p>
                <p className="cf-upload-signed-hint">
                  {uploadStatus === 'done'
                    ? `✓ Saved: ${uploadedFileName}`
                    : 'Print this form → get it signed → upload the scanned PDF or photo here to save it permanently.'}
                </p>
              </div>
            </div>

            <div className="cf-upload-signed-right">
              {uploadStatus === 'done' ? (
                <>
                  {uploadedFileUrl && (
                    <button type="button" className="cf-upload-view-btn" onClick={async () => {
                      if (!(await openUploadedFile(uploadedFileUrl))) { setUploadError('The saved copy could not be opened. Allow pop-ups for this site and try again.'); setUploadStatus('error'); }
                    }}>
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
                      View saved
                    </button>
                  )}
                  <button type="button" className="cf-upload-replace-btn" onClick={() => signedFormInputRef.current?.click()}>Replace</button>
                </>
              ) : uploadStatus === 'uploading' ? (
                <span className="cf-upload-spinner">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#8b5cf6" strokeWidth="2.5" strokeLinecap="round"><path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83"><animateTransform attributeName="transform" type="rotate" from="0 12 12" to="360 12 12" dur="0.8s" repeatCount="indefinite"/></path></svg>
                  Uploading…
                </span>
              ) : (
                <button
                  type="button"
                  className="cf-upload-signed-btn"
                  onClick={() => {
                    if (!student.studentId) {
                      setUploadError('Student record must be enrolled first before uploading a signed form.');
                      setUploadStatus('error');
                      return;
                    }
                    signedFormInputRef.current?.click();
                  }}
                  title={!student.studentId ? 'Enroll the student first' : 'Upload the scanned signed form'}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
                  Upload signed form
                </button>
              )}
            </div>

            {uploadStatus === 'error' && (
              <p className="cf-upload-error">⚠ {uploadError}</p>
            )}
          </div>
        </div>
      </div>

      <style jsx>{`
        .cf-backdrop {
          position: fixed;
          inset: 0;
          z-index: 900;
          background: rgba(0, 0, 0, 0.55);
          backdrop-filter: blur(3px);
          overflow-y: auto;
        }

        .cf-modal {
          background: #fff;
          max-width: 860px;
          margin: 24px auto;
          border-radius: 12px;
          box-shadow: 0 16px 60px rgba(0, 0, 0, 0.2);
          overflow: hidden;
        }

        .cf-toolbar {
          display: flex;
          align-items: center;
          gap: 10px;
          padding: 12px 18px;
          border-bottom: 1px solid #e5e7eb;
          background: #fff;
          flex-wrap: wrap;
        }

        .cf-close-btn {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          padding: 9px 16px;
          border: 1px solid #e5e7eb;
          border-radius: 9px;
          background: #fafafa;
          cursor: pointer;
          font-size: 13px;
          font-weight: 500;
          color: #374151;
          white-space: nowrap;
          transition: all 0.15s;
        }
        .cf-close-btn:hover { background: #f3f4f6; border-color: #d1d5db; }

        .cf-title {
          flex: 1;
          font-size: 14.5px;
          font-weight: 600;
          color: #111827;
          text-align: center;
          min-width: 120px;
        }

        .cf-toolbar-actions {
          display: flex;
          gap: 7px;
          flex-wrap: wrap;
        }

        /* Unified toolbar button */
        .cf-tb-btn {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          padding: 9px 16px;
          border-radius: 9px;
          border: 1px solid transparent;
          font-size: 13px;
          font-weight: 600;
          cursor: pointer;
          white-space: nowrap;
          transition: all 0.15s;
          position: relative;
        }
        .cf-tb-print {
          background: #fafafa;
          border-color: #e5e7eb;
          color: #374151;
        }
        .cf-tb-print:hover { background: #f3f4f6; border-color: #d1d5db; }
        .cf-tb-pdf {
          background: #6c3ce1;
          color: #fff;
          border-color: transparent;
          box-shadow: 0 3px 10px -3px rgba(108,60,225,0.4);
        }
        .cf-tb-pdf:hover {
          background: #5a2ee0;
          transform: translateY(-1px);
          box-shadow: 0 6px 16px -4px rgba(108,60,225,0.5);
        }
        /* Upload signed form button */
        .cf-tb-upload {
          background: #f0fdf4;
          border-color: #86efac;
          color: #16a34a;
        }
        .cf-tb-upload:hover { background: #dcfce7; border-color: #4ade80; }
        .cf-tb-upload-done {
          background: #16a34a;
          color: #fff;
          border-color: #15803d;
        }
        /* Blank form download */
        .cf-tb-blank {
          background: #fffbeb;
          border-color: #fcd34d;
          color: #b45309;
        }
        .cf-tb-blank:hover { background: #fef3c7; border-color: #f59e0b; }
        /* OCR scan & fill button */

        /* ——— OCR Review Modal ——— */
        /* OCR scanning progress overlay inside toolbar */

        @keyframes cfSlide { from { opacity: 0; transform: translateY(-6px); } to { opacity: 1; transform: translateY(0); } }

        /* Presets */
        /* Colors */
        /* Section toggles */
        .cf-settings-panel {
          background: #faf7ff;
          border-bottom: 1px solid #e9d5ff;
          padding: 0;
          animation: cfSlide 0.2s ease;
        }

        .cf-sp-header {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 16px;
          padding: 16px 24px 0;
          flex-wrap: wrap;
        }

        .cf-settings-title {
          margin: 0 0 2px;
          font-size: 15px;
          font-weight: 700;
          color: #0f172a;
        }

        .cf-settings-desc {
          margin: 0;
          font-size: 12.5px;
          color: #64748b;
        }

        .cf-sp-tabs {
          display: flex;
          gap: 4px;
          padding: 2px;
          background: rgba(0,0,0,0.04);
          border-radius: 10px;
        }

        .cf-sp-tab {
          padding: 6px 12px;
          border-radius: 8px;
          border: none;
          background: transparent;
          font-size: 12.5px;
          font-weight: 500;
          color: #64748b;
          cursor: pointer;
          transition: all 0.15s;
          white-space: nowrap;
        }
        .cf-sp-tab.active {
          background: #fff;
          color: #6c3ce1;
          font-weight: 600;
          box-shadow: 0 1px 4px rgba(0,0,0,0.08);
        }

        .cf-settings-grid {
          display: grid;
          grid-template-columns: repeat(2, 1fr);
          gap: 12px;
          padding: 16px 24px;
        }

        .cf-settings-field { display: flex; flex-direction: column; gap: 4px; }

        .cf-settings-label {
          font-size: 11.5px;
          font-weight: 600;
          color: #374151;
          text-transform: uppercase;
          letter-spacing: 0.4px;
        }

        .cf-settings-input {
          padding: 8px 10px;
          border: 1px solid #e5e7eb;
          border-radius: 8px;
          font-size: 13px;
          background: #fff;
          transition: border-color 0.15s, box-shadow 0.15s;
        }
        .cf-settings-input:focus { outline: none; border-color: #c4b5fd; box-shadow: 0 0 0 3px rgba(139,92,246,0.1); }
        .cf-input-error { border-color: #ef4444 !important; }
        .cf-input-error:focus { box-shadow: 0 0 0 3px rgba(239,68,68,0.15) !important; }
        .cf-inline-err { display: block; color: #ef4444; font-size: 11.5px; margin-top: 3px; }

        .cf-settings-actions {
          display: flex;
          gap: 8px;
          justify-content: space-between;
          align-items: center;
          padding: 12px 24px 16px;
          border-top: 1px solid #e9d5ff;
        }

        .cf-settings-reset {
          padding: 7px 14px;
          border: 1px solid #e5e7eb;
          background: #fff;
          border-radius: 8px;
          cursor: pointer;
          font-size: 12.5px;
          color: #6b7280;
          transition: all 0.12s;
        }
        .cf-settings-reset:hover { background: #fef2f2; border-color: #fecaca; color: #dc2626; }

        .cf-settings-cancel {
          padding: 8px 16px;
          border: 1px solid #e5e7eb;
          background: #fff;
          border-radius: 8px;
          cursor: pointer;
          font-size: 13px;
          color: #374151;
        }

        .cf-settings-save {
          padding: 8px 18px;
          background: linear-gradient(135deg, #6c3ce1, #8b5cf6);
          color: #fff;
          border: none;
          border-radius: 8px;
          cursor: pointer;
          font-size: 13px;
          font-weight: 600;
          box-shadow: 0 2px 8px -2px rgba(108,60,225,0.4);
          transition: all 0.15s;
        }
        .cf-settings-save:hover { box-shadow: 0 4px 14px -3px rgba(108,60,225,0.5); transform: translateY(-1px); }

        /* ── Layout tab ── */
        .cf-layout-tab { padding: 16px 24px; display: flex; flex-direction: column; gap: 20px; }
        .cf-import-tab { padding: 16px 24px; display: flex; flex-direction: column; gap: 16px; }

        .cf-field-group { display: flex; flex-direction: column; gap: 10px; }
        .cf-field-group-label {
          font-size: 10.5px;
          font-weight: 700;
          letter-spacing: 0.8px;
          color: #94a3b8;
          text-transform: uppercase;
        }

        /* Logo upload zone */
        .cf-logo-zone {
          border: 2px dashed #ddd6fe;
          border-radius: 12px;
          overflow: hidden;
          background: #faf5ff;
          min-height: 90px;
          transition: border-color 0.15s, background 0.15s;
        }
        .cf-logo-zone:hover { border-color: #c4b5fd; background: #f5f3ff; }

        .cf-logo-empty {
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          padding: 22px 16px;
          cursor: pointer;
          gap: 6px;
        }
        .cf-logo-upload-icon { display: block; margin-bottom: 4px; }
        .cf-logo-empty-title { margin: 0; font-size: 13.5px; font-weight: 600; color: #374151; }
        .cf-logo-empty-hint { margin: 0; font-size: 11.5px; color: #94a3b8; text-align: center; }
        .cf-logo-browse-btn {
          margin-top: 4px;
          padding: 6px 16px;
          background: #8b5cf6;
          color: #fff;
          border: none;
          border-radius: 7px;
          font-size: 12.5px;
          font-weight: 600;
          cursor: pointer;
        }

        .cf-logo-preview-wrap {
          padding: 12px 16px;
          display: flex;
          align-items: center;
          gap: 14px;
        }
        .cf-logo-preview-img { max-height: 60px; max-width: 160px; object-fit: contain; border-radius: 4px; }
        .cf-logo-preview-actions { display: flex; gap: 8px; }
        .cf-logo-change-btn {
          padding: 5px 12px;
          background: #fff;
          border: 1px solid #ddd6fe;
          border-radius: 7px;
          font-size: 12px;
          color: #6c3ce1;
          cursor: pointer;
          font-weight: 600;
        }
        .cf-logo-remove-btn {
          padding: 5px 12px;
          background: #fff;
          border: 1px solid #fecaca;
          border-radius: 7px;
          font-size: 12px;
          color: #dc2626;
          cursor: pointer;
        }

        .cf-logo-url-row {
          display: flex;
          align-items: center;
          gap: 8px;
          margin-top: 6px;
        }
        .cf-logo-url-or { font-size: 12px; color: #94a3b8; white-space: nowrap; }
        .cf-logo-url-input { flex: 1; }

        /* Layout picker */
        .cf-layout-picker {
          display: grid;
          grid-template-columns: repeat(5, 1fr);
          gap: 8px;
        }
        .cf-layout-option {
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 5px;
          padding: 8px 6px 9px;
          border: 1.5px solid #e5e7eb;
          border-radius: 10px;
          background: #fff;
          cursor: pointer;
          transition: all 0.15s;
        }
        .cf-layout-option:hover { border-color: #c4b5fd; background: #faf5ff; transform: translateY(-1px); box-shadow: 0 2px 8px rgba(139,92,246,0.10); }
        .cf-layout-option.active { border-color: #8b5cf6; background: #f5f3ff; box-shadow: 0 0 0 2.5px rgba(139,92,246,0.2); }
        .cf-layout-thumb { display: flex; align-items: center; justify-content: center; border-radius: 4px; overflow: hidden; box-shadow: 0 1px 3px rgba(0,0,0,0.08); }
        .cf-layout-option.active .cf-layout-thumb { box-shadow: 0 1px 6px rgba(139,92,246,0.25); }
        .cf-layout-name { font-size: 11px; font-weight: 700; color: #0f172a; }
        .cf-layout-desc { font-size: 9.5px; color: #94a3b8; text-align: center; line-height: 1.3; }
        .cf-field-group-hint { font-weight: 400; color: #94a3b8; font-size: 9.5px; text-transform: none; letter-spacing: 0; }

        /* Color pair */
        .cf-color-pair { display: flex; gap: 16px; }
        .cf-color-item { display: flex; flex-direction: column; gap: 6px; }
        .cf-color-input-wrap {
          display: flex;
          align-items: center;
          gap: 8px;
          border: 1px solid #e5e7eb;
          border-radius: 8px;
          padding: 4px 10px;
          background: #fff;
        }
        .cf-color-input-wrap input[type=color] { width: 28px; height: 28px; border: none; padding: 0; cursor: pointer; background: transparent; }
        .cf-color-input-wrap span { font-size: 12px; color: #374151; font-family: monospace; }

        /* Letterhead import */
        .cf-import-info { background: #f0f9ff; border: 1px solid #e0f2fe; border-radius: 10px; padding: 12px 16px; }
        .cf-import-how-title { margin: 0 0 6px; font-size: 12.5px; font-weight: 700; color: #0369a1; }
        .cf-import-steps { margin: 0 0 8px; padding-left: 18px; font-size: 12px; color: #0c4a6e; line-height: 1.6; }
        .cf-import-tip { margin: 0; font-size: 11.5px; color: #0369a1; }

        .cf-lh-zone {
          border: 2px dashed #ddd6fe;
          border-radius: 12px;
          background: #faf5ff;
          min-height: 90px;
          overflow: hidden;
          transition: border-color 0.15s;
        }
        .cf-lh-zone:hover { border-color: #c4b5fd; }
        .cf-lh-preview-wrap { padding: 12px 16px; display: flex; align-items: center; gap: 14px; }
        .cf-lh-preview-img { max-width: 100%; max-height: 80px; object-fit: contain; border-radius: 4px; border: 1px solid #e5e7eb; }
        .cf-lh-preview-actions { display: flex; gap: 8px; flex-shrink: 0; }

        /* ── Header layout variants ── */
        .cf-school-header {
          display: flex;
          align-items: center;
          gap: 14px;
          margin-bottom: 16px;
          padding: 14px 16px;
          border-radius: 10px;
          position: relative;
          transition: background 0.2s;
        }
        .cf-header-classic { flex-direction: row; }
        .cf-header-centered { flex-direction: column; text-align: center; align-items: center; }
        .cf-header-banner { padding: 20px 24px; border-radius: 12px; }
        .cf-header-minimal { padding: 8px 0; background: transparent !important; }
        .cf-header-letterhead { padding: 0; background: transparent !important; }

        .cf-logo-zone-header { flex-shrink: 0; }
        .cf-header-text-zone { flex: 1; min-width: 0; }
        .cf-header-centered .cf-header-text-zone { display: flex; flex-direction: column; align-items: center; }

        .cf-school-name { margin: 0; font-size: 20px; font-weight: 700; }
        .cf-school-motto { margin: 2px 0 0; font-size: 12px; font-style: italic; opacity: 0.75; }
        .cf-school-address { margin: 4px 0 0; font-size: 12px; }
        .cf-school-logo-img { width: 56px; height: 56px; object-fit: contain; }
        .cf-school-logo-placeholder { font-size: 36px; line-height: 1; }

        /* Inline edit trigger (screen only) */
        .cf-inline-edit-trigger {
          position: absolute;
          top: 8px;
          right: 8px;
          display: flex;
          align-items: center;
          gap: 5px;
          padding: 5px 10px;
          background: rgba(255,255,255,0.85);
          backdrop-filter: blur(4px);
          border: 1px solid rgba(0,0,0,0.08);
          border-radius: 7px;
          font-size: 11.5px;
          color: #6c3ce1;
          font-weight: 600;
          cursor: pointer;
          opacity: 0;
          transition: opacity 0.15s;
          pointer-events: auto;
        }
        .cf-school-header:hover .cf-inline-edit-trigger { opacity: 1; }

        .cf-inline-actions {
          position: absolute;
          top: 8px;
          right: 8px;
          display: flex;
          gap: 6px;
        }
        .cf-inline-save-btn {
          padding: 5px 12px;
          background: #059669;
          color: #fff;
          border: none;
          border-radius: 6px;
          font-size: 12px;
          font-weight: 600;
          cursor: pointer;
        }
        .cf-inline-cancel-btn {
          padding: 5px 10px;
          background: #fff;
          color: #dc2626;
          border: 1px solid #fecaca;
          border-radius: 6px;
          font-size: 12px;
          cursor: pointer;
        }

        .cf-inline-input {
          background: rgba(255,255,255,0.7);
          border: 1px dashed #c4b5fd;
          border-radius: 6px;
          padding: 4px 8px;
          font-family: inherit;
          outline: none;
          width: 100%;
          margin-bottom: 4px;
        }
        .cf-inline-input:focus { background: #fff; border-color: #8b5cf6; }
        .cf-inline-name { font-size: 18px; font-weight: 700; }
        .cf-inline-motto { font-size: 12px; font-style: italic; }
        .cf-inline-addr { font-size: 12px; }
        .cf-inline-row { display: flex; gap: 8px; }

        /* Letterhead header */
        .cf-lh-header-wrap { position: relative; margin-bottom: 16px; }
        .cf-lh-header-img { width: 100%; max-height: 140px; object-fit: cover; object-position: top; border-radius: 6px; display: block; }
        .cf-inline-edit-bar {
          position: absolute;
          bottom: 8px;
          right: 8px;
          display: flex;
          gap: 6px;
          align-items: center;
          background: rgba(255,255,255,0.9);
          padding: 4px 8px;
          border-radius: 8px;
          backdrop-filter: blur(4px);
        }
        .cf-inline-badge { font-size: 11px; color: #6c3ce1; font-weight: 600; }

        .cf-body {
          padding: 36px 48px;
        }
        .cf-header-img {
          display: block;
          width: 100%;
          max-height: 170px;
          object-fit: contain;
          margin-bottom: 16px;
        }
        .cf-header-img-placeholder {
          display: flex;
          align-items: center;
          justify-content: center;
          min-height: 80px;
          margin-bottom: 16px;
          border: 1.5px dashed #d1d5db;
          border-radius: 8px;
          background: #f9fafb;
          color: #9ca3af;
          font-size: 12.5px;
          text-align: center;
          padding: 12px;
        }

        .cf-print-date {
          font-size: 11px;
          color: #9ca3af;
          text-align: right;
          margin: 0 0 8px;
          display: none;
        }

        .cf-school-header {
          display: flex;
          align-items: center;
          gap: 16px;
          margin-bottom: 16px;
        }

        .cf-school-logo-placeholder { font-size: 40px; line-height: 1; flex-shrink: 0; }
        .cf-school-logo-img { width: 56px; height: 56px; object-fit: contain; flex-shrink: 0; }
        .cf-school-name { margin: 0; font-size: 22px; font-weight: 700; color: #111827; }
        .cf-school-address { margin: 4px 0 0; font-size: 12px; color: #6b7280; }
        .cf-divider { border: none; border-top: 2px solid #e5e7eb; margin: 16px 0; }

        .cf-form-title {
          margin: 0 0 6px;
          font-size: 18px;
          font-weight: 700;
          color: #111827;
          text-align: center;
          text-transform: uppercase;
          letter-spacing: 0.05em;
        }

        .cf-form-subtitle {
          text-align: center;
          font-size: 13px;
          color: #6b7280;
          margin: 0 0 24px;
        }

        .cf-section { margin-bottom: 24px; }

        .cf-section-heading {
          margin: 0 0 10px;
          font-size: 13px;
          font-weight: 700;
          text-transform: uppercase;
          letter-spacing: 0.08em;
          color: #6c3ce1;
          border-bottom: 1px solid #e5e7eb;
          padding-bottom: 6px;
        }

        .cf-detail-grid { display: flex; gap: 20px; align-items: flex-start; }

        .cf-student-photo {
          width: 100px; height: 120px; object-fit: cover;
          border-radius: 6px; border: 1px solid #e5e7eb; flex-shrink: 0;
        }

        .cf-photo-placeholder {
          width: 100px; height: 120px;
          border: 1px dashed #d1d5db; border-radius: 6px;
          display: flex; align-items: center; justify-content: center;
          font-size: 12px; color: #9ca3af; flex-shrink: 0;
        }

        .cf-table { width: 100%; border-collapse: collapse; font-size: 14px; }
        .cf-table th { text-align: left; width: 38%; padding: 6px 8px; color: #6b7280; font-weight: 500; vertical-align: top; }
        .cf-table td { padding: 6px 8px; color: #111827; vertical-align: top; }
        .cf-table tr:not(:last-child) td,
        .cf-table tr:not(:last-child) th { border-bottom: 1px solid #f3f4f6; }

        .cf-empty { font-size: 14px; color: #9ca3af; margin: 0; }

        .cf-primary-badge {
          display: inline-block;
          background: #6c3ce1;
          color: #fff;
          font-size: 10px;
          font-weight: 700;
          padding: 2px 8px;
          border-radius: 999px;
          letter-spacing: 0.05em;
          margin-bottom: 6px;
        }

        .cf-security-note {
          font-size: 12px;
          color: #92400e;
          background: #fef3c7;
          border: 1px solid #f59e0b;
          border-radius: 6px;
          padding: 8px 12px;
          margin: 8px 0 0;
        }

        .cf-status-ok { color: #047857; font-weight: 600; }
        .cf-status-pending { color: #92400e; }

        .cf-marks-list {
          margin: 8px 0 0;
          padding-left: 20px;
          font-size: 14px;
          color: #111827;
        }
        .cf-marks-list li { margin-bottom: 4px; }

        .cf-declaration {
          white-space: pre-line;
          font-size: 13.5px;
          color: #374151;
          line-height: 1.7;
          margin: 0;
          text-align: justify;
        }

        .cf-signatures {
          display: grid;
          grid-template-columns: repeat(3, 1fr);
          gap: 24px;
          margin-top: 40px;
        }

        .cf-sig-block { display: flex; flex-direction: column; gap: 8px; }
        .cf-sig-line { height: 1px; background: #374151; }
        .cf-sig-label { margin: 0; font-size: 11px; color: #6b7280; text-align: center; }

        /* ── Upload signed form footer ── */
        .cf-upload-signed-bar {
          margin: 24px 0 8px;
          border: 1.5px dashed #c4b5fd;
          border-radius: 12px;
          background: linear-gradient(135deg, #faf5ff 0%, #f5f3ff 100%);
          padding: 14px 18px;
          display: flex;
          align-items: center;
          gap: 14px;
          flex-wrap: wrap;
        }
        .cf-upload-signed-left {
          display: flex;
          align-items: center;
          gap: 12px;
          flex: 1;
          min-width: 0;
        }
        .cf-upload-signed-icon {
          width: 38px;
          height: 38px;
          border-radius: 9px;
          background: #ede9fe;
          display: flex;
          align-items: center;
          justify-content: center;
          color: #7c3aed;
          flex-shrink: 0;
        }
        .cf-upload-signed-title {
          margin: 0 0 2px;
          font-size: 13px;
          font-weight: 700;
          color: #4c1d95;
        }
        .cf-upload-signed-hint {
          margin: 0;
          font-size: 11.5px;
          color: #6d28d9;
          opacity: 0.75;
          line-height: 1.4;
        }
        .cf-upload-signed-right {
          display: flex;
          align-items: center;
          gap: 8px;
          flex-shrink: 0;
        }
        .cf-upload-signed-btn {
          display: flex;
          align-items: center;
          gap: 6px;
          padding: 9px 16px;
          border-radius: 9px;
          border: 1.5px solid #7c3aed;
          background: #7c3aed;
          color: #fff;
          font-size: 13px;
          font-weight: 600;
          cursor: pointer;
          transition: all 0.15s;
        }
        .cf-upload-signed-btn:hover { background: #6d28d9; border-color: #6d28d9; transform: translateY(-1px); box-shadow: 0 3px 10px rgba(124,58,237,0.3); }
        .cf-upload-view-btn {
          display: flex;
          align-items: center;
          gap: 5px;
          padding: 7px 12px;
          border-radius: 8px;
          border: 1.5px solid #10b981;
          background: #ecfdf5;
          color: #065f46;
          font-size: 12px;
          font-weight: 600;
          text-decoration: none;
          cursor: pointer;
          transition: all 0.15s;
        }
        .cf-upload-view-btn:hover { background: #d1fae5; }
        .cf-upload-replace-btn {
          padding: 7px 12px;
          border-radius: 8px;
          border: 1.5px solid #d1d5db;
          background: #fff;
          color: #374151;
          font-size: 12px;
          font-weight: 500;
          cursor: pointer;
        }
        .cf-upload-replace-btn:hover { border-color: #7c3aed; color: #7c3aed; }
        .cf-upload-spinner {
          display: flex;
          align-items: center;
          gap: 7px;
          font-size: 13px;
          color: #7c3aed;
          font-weight: 500;
        }
        .cf-upload-error {
          width: 100%;
          margin: 4px 0 0;
          font-size: 12px;
          color: #dc2626;
          background: #fef2f2;
          border: 1px solid #fecaca;
          border-radius: 7px;
          padding: 6px 10px;
        }

      `}</style>
    </div>
  );
}

export default ConsentForm;
