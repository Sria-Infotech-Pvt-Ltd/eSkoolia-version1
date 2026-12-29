"use client";

/** Old marksheets and any other paper a school wants on file. Each one is saved to the student as soon as it is added. */
import { useRef, useState } from "react";
import { apiRequestWithRefresh } from "@/lib/api-auth";
import { openUploadedFile } from "@/lib/open-uploaded-file";

export interface StudentPaper { id: number; document_type: string; title?: string; original_name?: string; file_url?: string | null; uploaded_at?: string }
export type ExtraPaperType = "marksheet" | "other";
export const isExtraPaper = (paper: StudentPaper) => paper.document_type === "marksheet" || paper.document_type === "other";

const GROUPS: Array<{ type: ExtraPaperType; title: string; note: string; hint: string }> = [
  { type: "marksheet", title: "Previous Academic Marksheets", note: "Marksheets or report cards of earlier years.", hint: "e.g. Class 5 Report Card" },
  { type: "other", title: "Other Documents", note: "Anything else your school keeps, such as an income certificate.", hint: "Document name" },
];
const MOST = 10;
const ACCEPT = ".pdf,.jpg,.jpeg,.png";

interface Props {
  papers: StudentPaper[];
  onChange: (papers: StudentPaper[]) => void;
  /** Saves one paper to the student (as a draft first when needed). Throws with the reason when it cannot. */
  onUpload: (type: ExtraPaperType, file: File, title: string) => Promise<StudentPaper>;
}

export function StudentExtraPapers(props: Props) {
  return <>{GROUPS.map((group) => <PaperGroup key={group.type} {...group} {...props} />)}</>;
}

function PaperGroup({ type, title, note, hint, papers, onChange, onUpload }: Props & (typeof GROUPS)[number]) {
  const [name, setName] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const picker = useRef<HTMLInputElement>(null);
  const mine = papers.filter((p) => p.document_type === type);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try { await work(); } catch (e) { setError(e instanceof Error ? e.message : "Could not save. Please try again."); } finally { setBusy(false); }
  };
  const add = () => run(async () => {
    if (!name.trim()) throw new Error("Please give the document a name.");
    if (!file) throw new Error("Please choose the file.");
    const saved = await onUpload(type, file, name.trim());
    onChange([...papers, saved]);
    setName("");
    setFile(null);
  });
  const remove = (paper: StudentPaper) => run(async () => {
    if (!window.confirm(`Remove "${paper.title}"? The file is deleted.`)) return;
    await apiRequestWithRefresh(`/api/v1/students/documents/${paper.id}/`, { method: "DELETE" });
    onChange(papers.filter((p) => p.id !== paper.id));
  });

  return (
    <div className="doc-subsection">
      <h4 className="doc-subsection-title">{title}</h4>
      <p className="doc-subsection-note">{note} PDF, JPG or PNG up to 5 MB, {MOST} at most.</p>
      {mine.length < MOST && (
        <div className="doc-add-row">
          <input type="text" className="doc-add-input" aria-label={`${title}: name`} placeholder={hint} maxLength={150} value={name} onChange={(e) => { setName(e.target.value); setError(""); }} />
          <button type="button" className="doc-pick-btn" onClick={() => picker.current?.click()}>{file ? file.name.slice(0, 24) : "Choose file"}</button>
          <input ref={picker} type="file" accept={ACCEPT} aria-label={`${title}: file`} style={{ display: "none" }}
            onChange={(e) => { setFile(e.target.files?.[0] ?? null); setError(""); e.target.value = ""; }} />
          <button type="button" className="doc-add-btn" disabled={busy} onClick={() => void add()}>{busy ? "Saving…" : "Add"}</button>
        </div>
      )}
      {error && <p className="doc-err-msg" role="alert">{error}</p>}
      {mine.length > 0 && (
        <div className="doc-file-list">
          {mine.map((paper) => (
            <div key={paper.id} className="doc-file-row">
              <span className="doc-file-icon">{/\.pdf$/i.test(paper.original_name ?? "") ? "PDF" : "IMG"}</span>
              <div className="doc-file-info">
                <span className="doc-file-name">{paper.title}</span>
                <span className="doc-file-fname">{paper.original_name}</span>
              </div>
              <div className="doc-file-actions">
                <button type="button" className="doc-act-btn" onClick={() => run(async () => { if (paper.file_url && !(await openUploadedFile(paper.file_url))) throw new Error("The file could not be opened."); })}>Open</button>
                <button type="button" className="doc-act-btn doc-act-danger" disabled={busy} onClick={() => void remove(paper)}>Delete</button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
