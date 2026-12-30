"use client";

/** The papers on file for one student, each opened with a click, and what is still to be handed in. */
import { useEffect, useState } from "react";
import { FileCheck2, FileWarning } from "lucide-react";
import { ProCard, ProRow, ProRows } from "@/components/common/ProfilePanel";
import { apiRequestWithRefresh } from "@/lib/api-auth";
import { extractListData, type ListApiResponse } from "@/lib/pagination";
import { openUploadedFile } from "@/lib/open-uploaded-file";
import type { StudentPaper } from "@/components/students/StudentExtraPapers";
import type { StudentState } from "@/lib/student-status";

const NAMES: Record<string, string> = {
  birth_certificate: "Birth certificate", aadhaar_card: "Aadhaar card", medical_information: "Medical information",
  caste_certificate: "Caste certificate", udid_card: "UDID / disability certificate", transfer_certificate: "Transfer certificate",
  marksheet: "Marksheet", consent_form: "Signed consent form", other: "Other document",
};
const day = (iso: string) => iso.slice(0, 10).split("-").reverse().join("/");

export function StudentPapers({ studentId, missing }: { studentId: number; missing: NonNullable<StudentState["missing_documents"]> }) {
  const [papers, setPapers] = useState<StudentPaper[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let left = false;
    setPapers(null);
    setError("");
    apiRequestWithRefresh<ListApiResponse<StudentPaper>>(`/api/v1/students/documents/?student=${studentId}&page_size=100`)
      .then((r) => { if (!left) setPapers(extractListData(r)); })
      .catch(() => { if (!left) setError("Could not load the documents. Please close this and try again."); });
    return () => { left = true; };
  }, [studentId]);

  const open = async (paper: StudentPaper) => {
    setError(await openUploadedFile(paper.file_url!) ? "" : "Could not open the file. Allow pop-ups for this site and try again.");
  };

  return (
    <div className="pro-grid">
      <ProCard title="On file" icon={FileCheck2}>
        {error && <p className="pro-note pro-note--bad" role="alert">{error}</p>}
        {!papers && !error && <p className="pro-note">Loading…</p>}
        {papers?.length === 0 && <p className="pro-note">No documents have been uploaded yet.</p>}
        {!!papers?.length && (
          <ProRows>
            {papers.map((p) => {
              const name = p.title || NAMES[p.document_type] || "Document";
              return (
                <ProRow key={p.id} label={`${name}${p.uploaded_at ? ` · ${day(p.uploaded_at)}` : ""}`}>
                  {p.file_url ? <button type="button" className="erp-btn" aria-label={`Open ${name}`} onClick={() => void open(p)}>Open</button> : "File missing"}
                </ProRow>
              );
            })}
          </ProRows>
        )}
      </ProCard>
      {missing.length > 0 && (
        <ProCard title="Still to hand in" icon={FileWarning}>
          <ProRows>{missing.map((d) => <ProRow key={d.type} label={d.label}>{d.due ? `Promised by ${day(d.due)}` : "No date given"}</ProRow>)}</ProRows>
        </ProCard>
      )}
    </div>
  );
}
