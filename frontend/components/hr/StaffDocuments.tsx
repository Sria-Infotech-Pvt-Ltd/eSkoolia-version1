"use client";

/** Papers on the staff file. The person hands in a better copy or a new certificate; HR checks it before it is filed. */
import { useCallback, useEffect, useRef, useState } from "react";
import { apiRequestWithRefresh } from "@/lib/api-auth";
import { openUploadedFile } from "@/lib/open-uploaded-file";
import { Card, Said, displayDate, inputStyle, labelStyle, linkStyle, mainButton, plainButton, quiet, rowStyle, why } from "./staffProfileParts";

export interface StaffPaper { id: number; document_type_display: string; file_name: string; file_url: string }
export interface PaperRequest {
  id: number; staff_name: string; replaces: number | null; document_label: string; file_name: string; file_url: string; reason: string;
  status: "pending" | "approved" | "rejected"; decision_note: string; decided_by_name: string; created_at: string;
}

const URL_ = "/api/v1/hr/document-requests/";
const STATE = { pending: ["Waiting for HR", "var(--warn)"], approved: ["Approved", "var(--ok)"], rejected: ["Rejected", "var(--danger)"] } as const;

function HandIn({ replaces, onDone, onCancel }: { replaces?: StaffPaper; onDone: () => void; onCancel?: () => void }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; bad?: boolean } | null>(null);
  const file = useRef<HTMLInputElement>(null);

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    const chosen = file.current?.files?.[0];
    if (!chosen) return setMessage({ text: "Please choose the file.", bad: true });
    const body = new FormData();
    body.append("file", chosen);
    if (replaces) {
      body.append("replaces", String(replaces.id));
      body.append("reason", text.trim());
    } else {
      body.append("title", text.trim());
    }
    setBusy(true);
    try {
      await apiRequestWithRefresh(URL_, { method: "POST", body });
      setText("");
      if (file.current) file.current.value = "";
      setMessage({ text: "Sent. HR will check it." });
      onDone();
    } catch (err) {
      setMessage(why(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(e) => void send(e)} style={{ padding: "12px 0" }}>
      <div style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", alignItems: "end" }}>
        <label style={labelStyle}>{replaces ? "Why does it need replacing?" : "Name of the certificate"}
          <input required value={text} maxLength={replaces ? 300 : 120} onChange={(e) => setText(e.target.value)} style={inputStyle} />
        </label>
        <label style={labelStyle}>File (PDF, JPG or PNG, up to 5 MB)
          <input ref={file} required type="file" accept=".pdf,.jpg,.jpeg,.png" style={inputStyle} />
        </label>
        <div style={{ display: "flex", gap: 8 }}>
          <button type="submit" disabled={busy} style={mainButton}>{busy ? "Sending…" : "Send to HR"}</button>
          {onCancel && <button type="button" onClick={onCancel} style={plainButton}>Cancel</button>}
        </div>
      </div>
      <Said message={message} />
    </form>
  );
}

function RequestRow({ row, own, mayDecide, onDone }: { row: PaperRequest; own: boolean; mayDecide: boolean; onDone: () => void }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; bad?: boolean } | null>(null);
  const [word, color] = STATE[row.status];

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await work();
      onDone();
    } catch (e) {
      setMessage(why(e));
      setBusy(false);
    }
  };
  const decide = (action: "approve" | "reject") => {
    if (action === "reject" && !note.trim()) return setMessage({ text: "Please write why, so they know what to fix.", bad: true });
    void run(() => apiRequestWithRefresh(`${URL_}${row.id}/`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, note: note.trim() }) }));
  };

  return (
    <div style={{ ...rowStyle, display: "block" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <span>
          <strong>{row.replaces ? `New copy of ${row.document_label}` : row.document_label}</strong>
          <span style={{ ...quiet, display: "block", overflowWrap: "anywhere" }}>
            {[!own && row.staff_name, displayDate(row.created_at), row.reason, row.decision_note && `HR: ${row.decision_note}`].filter(Boolean).join(" · ")}
          </span>
        </span>
        <span style={{ display: "flex", gap: 12, alignItems: "center" }}>
          <button type="button" onClick={() => void openUploadedFile(row.file_url)} style={linkStyle}>Open</button>
          {own && row.status === "pending" && (
            <button type="button" disabled={busy} onClick={() => void run(() => apiRequestWithRefresh(`${URL_}${row.id}/`, { method: "DELETE" }))} style={{ ...linkStyle, color: "var(--danger)" }}>Take back</button>
          )}
          <span style={{ color, fontWeight: 600, fontSize: 12.5 }}>{word}</span>
        </span>
      </div>
      {mayDecide && !own && row.status === "pending" && (
        <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
          <input aria-label="Note" placeholder="Note (needed if you reject)" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} style={{ ...inputStyle, flex: 1, minWidth: 180, width: "auto" }} />
          <button type="button" disabled={busy} onClick={() => decide("approve")} style={mainButton}>Approve</button>
          <button type="button" disabled={busy} onClick={() => decide("reject")} style={{ ...plainButton, color: "var(--danger)" }}>Reject</button>
        </div>
      )}
      <Said message={message} />
    </div>
  );
}

export function StaffDocuments({ documents, requests, own, mayDecide, onDone }: {
  documents: StaffPaper[]; requests: PaperRequest[]; own: boolean; mayDecide: boolean; onDone: () => void;
}) {
  const [replacing, setReplacing] = useState<number | null>(null);
  const waiting = new Set(requests.filter((r) => r.status === "pending").map((r) => r.replaces));
  return (
    <>
      <Card title="Documents" empty={!documents.length && "No documents on file."}>
        {documents.map((d) => (
          <div key={d.id}>
            <div style={rowStyle}>
              <span>
                <strong>{d.document_type_display}</strong>
                <span style={{ ...quiet, display: "block", overflowWrap: "anywhere" }}>{d.file_name}</span>
              </span>
              <span style={{ display: "flex", gap: 14, alignItems: "center" }}>
                {d.file_url && <button type="button" onClick={() => void openUploadedFile(d.file_url)} style={linkStyle}>Open</button>}
                {own && (waiting.has(d.id) ? <span style={quiet}>New copy waiting</span>
                  : <button type="button" onClick={() => setReplacing(replacing === d.id ? null : d.id)} style={linkStyle}>Replace</button>)}
              </span>
            </div>
            {own && replacing === d.id && !waiting.has(d.id) && <HandIn replaces={d} onCancel={() => setReplacing(null)} onDone={() => { setReplacing(null); onDone(); }} />}
          </div>
        ))}
      </Card>
      {own && <Card title="Add a new certificate"><HandIn onDone={onDone} /></Card>}
      {requests.length > 0 && (
        <Card title={own ? "What you handed in" : "Handed in"}>
          {requests.map((r) => <RequestRow key={r.id} row={r} own={own} mayDecide={mayDecide} onDone={onDone} />)}
        </Card>
      )}
    </>
  );
}

/** On the staff list: papers of the whole school that wait for HR. */
export function PapersToCheck({ mayDecide }: { mayDecide: boolean }) {
  const [rows, setRows] = useState<PaperRequest[]>([]);
  const load = useCallback(() => {
    apiRequestWithRefresh<{ results: PaperRequest[] }>(URL_, { cache: "no-store", silent401: true }).then((r) => setRows(r.results)).catch(() => setRows([]));
  }, []);
  useEffect(load, [load]);
  if (!rows.length) return null;
  return (
    <Card title={`Staff documents to check (${rows.length})`}>
      {rows.map((r) => <RequestRow key={r.id} row={r} own={false} mayDecide={mayDecide} onDone={load} />)}
    </Card>
  );
}
