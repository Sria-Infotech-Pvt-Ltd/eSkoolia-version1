"use client";
import { AuthImage } from "@/components/shared/AuthImage";
import React, { useRef } from "react";
import { useDocumentBranding } from "@/hooks/useDocumentBranding";
import { fillNames, openPrintWindow } from "@/lib/document-branding";

const DEFAULT_DECLARATION = "I, {staffName}, confirm that all information provided above is accurate and complete to the best of my knowledge, and consent to the school retaining it for employment and administrative purposes.";

function val(v: string | undefined | null): string {
  const text = String(v ?? "").trim();
  const date = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  return date ? `${date[3]}-${date[2]}-${date[1]}` : text || "—";
}

export interface StaffVerificationData {
  photo?: string;
  first_name?: string;
  middle_name?: string;
  last_name?: string;
  staff_code?: string;
  date_of_birth?: string;
  gender?: string;
  blood_group_input?: string;
  mother_tongue?: string;
  religion?: string;
  nationality?: string;
  status?: string;
  departmentName?: string;
  designationName?: string;
  role?: string;
  joining_date?: string;
  employment_type?: string;
  reporting_manager?: string;
  mobile?: string;
  personal_email?: string;
  official_email?: string;
  current_address_line1?: string;
  current_city?: string;
  current_state?: string;
  current_pin?: string;
  emergency_name?: string;
  emergency_relation?: string;
  emergency_phone?: string;
  aadhaar_number?: string;
  pan_number?: string;
  bank_name?: string;
  bank_account_number?: string;
  ifsc_code?: string;
}

interface StaffVerificationFormProps {
  onClose: () => void;
  staff: StaffVerificationData;
  onSavePdf: () => Promise<void> | void;
  saving?: boolean;
}

export function StaffVerificationForm({ onClose, staff, onSavePdf, saving }: StaffVerificationFormProps) {
  // Header image + declaration text come from Settings > Document Branding —
  // one central place, shared with the student verification form, fee
  // receipts, and payslips — instead of a per-browser localStorage blob.
  const { headerImageDataUrl, declarationText, branding, loading: brandingLoading } = useDocumentBranding('staff_onboarding', DEFAULT_DECLARATION);
  const modalRef = useRef<HTMLDivElement>(null);

  const fullName = [staff.first_name, staff.middle_name, staff.last_name].filter(Boolean).join(" ") || "—";

  const printFormInNewWindow = () => {
    const el = modalRef.current;
    if (!el) { window.print(); return; }
    const styleHTML = Array.from(document.querySelectorAll<HTMLElement>('style, link[rel="stylesheet"]'))
      .map((n) => n.outerHTML)
      .join("\n");
    const printWin = window.open("", "_blank", "width=900,height=700,menubar=no,toolbar=no,status=no");
    if (!printWin) { window.print(); return; }
    const clone = el.cloneNode(true) as HTMLElement;
    clone.querySelectorAll<HTMLElement>(".sv-toolbar, .no-print").forEach((n) => n.remove());
    openPrintWindow(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8"/>
  <base href="${window.location.origin}/"/>
  <title>Staff Verification Form</title>
  ${styleHTML}
  <style>
    @page { size: A4; margin: 14mm 12mm; }
    html, body { margin: 0; padding: 0; background: #fff; }
    .sv-toolbar, .no-print { display: none !important; }
    .sv-modal { position: static !important; margin: 0 !important; max-width: 100% !important; width: 100% !important; box-shadow: none !important; border-radius: 0 !important; overflow: visible !important; max-height: none !important; }
    .sv-section { page-break-inside: avoid; break-inside: avoid; }
  </style>
</head>
<body>${clone.outerHTML}</body>
</html>`, printWin);
  };

  return (
    <div className="sv-backdrop" onClick={(e) => { e.stopPropagation(); onClose(); }}>
      <div ref={modalRef} className="sv-modal" onClick={(e) => e.stopPropagation()}>
        <div className="sv-toolbar">
          <button type="button" className="sv-close-btn" onClick={onClose}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><path d="M19 12H5M12 5l-7 7 7 7"/></svg>
            Close
          </button>
          <span className="sv-title">Staff Verification Form</span>
          <div className="sv-toolbar-actions">
            <button type="button" className="sv-tb-btn sv-tb-print" disabled={brandingLoading} title={brandingLoading ? "Loading the school header" : undefined} onClick={printFormInNewWindow}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/></svg>
              Print
            </button>
            <button type="button" className="sv-tb-btn sv-tb-pdf" disabled={!!saving || brandingLoading} onClick={() => void onSavePdf()}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
              {saving ? "Saving…" : "Save PDF"}
            </button>
          </div>
        </div>

        <div className="sv-body">
          {headerImageDataUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={headerImageDataUrl} alt="School header" className="sv-header-img" />
          ) : (
            <div className="sv-header-img-placeholder">
              {brandingLoading ? "Loading school header…" : branding.school.name || "School"}
            </div>
          )}
          <hr className="sv-divider no-print" />

          <h2 className="sv-form-title">Staff Verification Form</h2>
          <p className="sv-form-subtitle">Please verify all details. Contact HR if any information is incorrect.</p>

          <div className="sv-section">
            <h3 className="sv-section-heading">1. Personal Identity</h3>
            <div className="sv-detail-grid">
              {staff.photo ? (
                <AuthImage src={staff.photo} alt="Staff photo" className="sv-staff-photo" />
              ) : (
                <div className="sv-photo-placeholder">Photo</div>
              )}
              <table className="sv-table">
                <tbody>
                  <tr><th>Full Name</th><td>{fullName}</td></tr>
                  <tr><th>Staff Code</th><td>{val(staff.staff_code)}</td></tr>
                  <tr><th>Date of Birth</th><td>{val(staff.date_of_birth)}</td></tr>
                  <tr><th>Gender</th><td>{val(staff.gender)}</td></tr>
                  <tr><th>Blood Group</th><td>{val(staff.blood_group_input)}</td></tr>
                  <tr><th>Mother Tongue</th><td>{val(staff.mother_tongue)}</td></tr>
                  <tr><th>Religion</th><td>{val(staff.religion)}</td></tr>
                  <tr><th>Nationality</th><td>{val(staff.nationality)}</td></tr>
                  <tr><th>Status</th><td style={{ textTransform: "capitalize" }}>{val(staff.status)}</td></tr>
                </tbody>
              </table>
            </div>
          </div>

          <div className="sv-section">
            <h3 className="sv-section-heading">2. Role &amp; Employment</h3>
            <table className="sv-table">
              <tbody>
                <tr><th>Department</th><td>{val(staff.departmentName)}</td></tr>
                <tr><th>Designation</th><td>{val(staff.designationName)}</td></tr>
                <tr><th>Role / Access</th><td>{val(staff.role)}</td></tr>
                <tr><th>Joining Date</th><td>{val(staff.joining_date)}</td></tr>
                <tr><th>Employment Type</th><td>{val(staff.employment_type)}</td></tr>
                <tr><th>Reporting Manager</th><td>{val(staff.reporting_manager)}</td></tr>
              </tbody>
            </table>
          </div>

          <div className="sv-section">
            <h3 className="sv-section-heading">3. Contact &amp; Address</h3>
            <table className="sv-table">
              <tbody>
                <tr><th>Mobile</th><td>{val(staff.mobile)}</td></tr>
                <tr><th>Personal Email</th><td>{val(staff.personal_email)}</td></tr>
                <tr><th>Official Email</th><td>{val(staff.official_email)}</td></tr>
                <tr><th>Address</th><td>{val([staff.current_address_line1, staff.current_city, staff.current_state, staff.current_pin].filter(Boolean).join(", "))}</td></tr>
              </tbody>
            </table>
          </div>

          <div className="sv-section">
            <h3 className="sv-section-heading">4. Emergency Contact</h3>
            <table className="sv-table">
              <tbody>
                <tr><th>Name</th><td>{val(staff.emergency_name)}</td></tr>
                <tr><th>Relation</th><td>{val(staff.emergency_relation)}</td></tr>
                <tr><th>Mobile</th><td>{val(staff.emergency_phone)}</td></tr>
              </tbody>
            </table>
          </div>

          <div className="sv-section">
            <h3 className="sv-section-heading">5. Government &amp; Bank</h3>
            <table className="sv-table">
              <tbody>
                <tr><th>Aadhaar Number</th><td>{val(staff.aadhaar_number)}</td></tr>
                <tr><th>PAN Number</th><td>{val(staff.pan_number)}</td></tr>
                <tr><th>Bank Name</th><td>{val(staff.bank_name)}</td></tr>
                <tr><th>Account Number</th><td>{val(staff.bank_account_number)}</td></tr>
                <tr><th>IFSC Code</th><td>{val(staff.ifsc_code)}</td></tr>
              </tbody>
            </table>
          </div>

          <div className="sv-section">
            <h3 className="sv-section-heading">Declaration</h3>
            <p style={{ whiteSpace: "pre-line", fontSize: 12, lineHeight: 1.7, color: "#374151", background: "#fafafa", border: "1px solid #e5e7eb", borderRadius: 6, padding: "10px 12px" }}>
              {fillNames(declarationText, { staffName: fullName === "—" ? "" : fullName })}
            </p>
            <div style={{ display: "flex", gap: 20, marginTop: 20, paddingTop: 12, borderTop: "1px solid #e5e7eb" }}>
              <div style={{ flex: 1, textAlign: "center" }}>
                <div style={{ borderBottom: "1.5px solid #374151", height: 36, marginBottom: 4 }} />
                <div style={{ fontSize: 10, color: "#6b7280" }}>Staff Signature &amp; Date</div>
              </div>
              <div style={{ flex: 1, textAlign: "center" }}>
                <div style={{ borderBottom: "1.5px solid #374151", height: 36, marginBottom: 4 }} />
                <div style={{ fontSize: 10, color: "#6b7280" }}>HR Officer Signature &amp; Date</div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <style jsx>{`
        .sv-backdrop {
          position: fixed; inset: 0; z-index: 900;
          background: rgba(0, 0, 0, 0.55); backdrop-filter: blur(3px); overflow-y: auto;
        }
        .sv-modal {
          background: #fff; max-width: 860px; margin: 24px auto;
          border-radius: 12px; box-shadow: 0 16px 60px rgba(0, 0, 0, 0.2); overflow: hidden;
        }
        .sv-toolbar {
          display: flex; align-items: center; gap: 10px; padding: 12px 18px;
          border-bottom: 1px solid #e5e7eb; background: #fff; flex-wrap: wrap;
        }
        .sv-close-btn {
          display: inline-flex; align-items: center; gap: 6px; padding: 9px 16px;
          border: 1px solid #e5e7eb; border-radius: 9px; background: #fafafa; cursor: pointer;
          font-size: 13px; font-weight: 500; color: #374151; white-space: nowrap; transition: all 0.15s;
        }
        .sv-close-btn:hover { background: #f3f4f6; border-color: #d1d5db; }
        .sv-title { flex: 1; font-size: 14.5px; font-weight: 600; color: #111827; text-align: center; min-width: 120px; }
        .sv-toolbar-actions { display: flex; gap: 7px; flex-wrap: wrap; }
        .sv-tb-btn {
          display: inline-flex; align-items: center; gap: 6px; padding: 9px 16px;
          border-radius: 9px; border: 1px solid transparent; font-size: 13px; font-weight: 600;
          cursor: pointer; white-space: nowrap; transition: all 0.15s; position: relative;
        }
        .sv-tb-print { background: #fafafa; border-color: #e5e7eb; color: #374151; }
        .sv-tb-print:hover { background: #f3f4f6; border-color: #d1d5db; }
        .sv-tb-pdf { background: #6c3ce1; color: #fff; border-color: transparent; box-shadow: 0 3px 10px -3px rgba(108,60,225,0.4); }
        .sv-tb-pdf:hover { background: #5a2ee0; transform: translateY(-1px); box-shadow: 0 6px 16px -4px rgba(108,60,225,0.5); }
        .sv-tb-pdf:disabled { opacity: 0.65; cursor: wait; transform: none; }


        .sv-body { padding: 36px 48px; }
        .sv-header-img { display: block; width: 100%; max-height: 170px; object-fit: contain; margin-bottom: 16px; }
        .sv-header-img-placeholder {
          display: flex; align-items: center; justify-content: center; min-height: 80px; margin-bottom: 16px;
          border: 1.5px dashed #d1d5db; border-radius: 8px; background: #f9fafb; color: #9ca3af;
          font-size: 12.5px; text-align: center; padding: 12px;
        }
        .sv-divider { border: none; border-top: 2px solid #e5e7eb; margin: 16px 0; }
        .sv-form-title { margin: 0 0 6px; font-size: 18px; font-weight: 700; color: #111827; text-align: center; text-transform: uppercase; letter-spacing: 0.05em; }
        .sv-form-subtitle { text-align: center; font-size: 13px; color: #6b7280; margin: 0 0 24px; }
        .sv-section { margin-bottom: 24px; }
        .sv-section-heading { margin: 0 0 10px; font-size: 13px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.08em; color: #6c3ce1; border-bottom: 1px solid #e5e7eb; padding-bottom: 6px; }
        .sv-detail-grid { display: flex; gap: 20px; align-items: flex-start; }
        .sv-staff-photo { width: 100px; height: 120px; object-fit: cover; border-radius: 6px; border: 1px solid #e5e7eb; flex-shrink: 0; }
        .sv-photo-placeholder { width: 100px; height: 120px; border: 1px dashed #d1d5db; border-radius: 6px; display: flex; align-items: center; justify-content: center; font-size: 12px; color: #9ca3af; flex-shrink: 0; }
        .sv-table { width: 100%; border-collapse: collapse; font-size: 14px; }
        .sv-table th { text-align: left; width: 38%; padding: 6px 8px; color: #6b7280; font-weight: 500; vertical-align: top; }
        .sv-table td { padding: 6px 8px; color: #111827; vertical-align: top; }
        .sv-table tr:not(:last-child) td, .sv-table tr:not(:last-child) th { border-bottom: 1px solid #f3f4f6; }
      `}</style>
    </div>
  );
}
