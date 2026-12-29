"use client";

/** Gives a parent the school's admission form: sent from a phone, by email, by WhatsApp, or on paper. */
import { useState } from "react";
import { Said, inputStyle, labelStyle, mainButton, plainButton, quiet, why } from "@/components/hr/staffProfileParts";
import { useDocumentBranding } from "@/hooks/useDocumentBranding";
import { buildAdmissionForm, formFileName } from "@/lib/admission-form-pdf";
import { apiRequestWithRefresh } from "@/lib/api-auth";

interface Props {
  classes: string[];
  states: string[];
  languages: readonly string[];
  /** The email already typed for this student, if any. */
  email?: string;
  onClose: () => void;
}

const row: React.CSSProperties = { border: "1px solid var(--bd-2)", borderRadius: 12, padding: "12px 14px", background: "var(--bg-1)", display: "grid", gap: 8 };

function saveAs(file: File) {
  const url = URL.createObjectURL(file);
  const link = Object.assign(document.createElement("a"), { href: url, download: file.name });
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function ShareAdmissionForm({ classes, states, languages, email = "", onClose }: Props) {
  const { branding, loading } = useDocumentBranding("admission");
  const [to, setTo] = useState(email);
  const [busy, setBusy] = useState("");
  const [said, setSaid] = useState<{ text: string; bad?: boolean } | null>(null);
  const school = branding.school.name || "our school";

  const form = async () => new File([await buildAdmissionForm(branding, { classes, states, languages: [...languages] })], formFileName(branding.school.name || ""), { type: "application/pdf" });
  const message = `Dear parent,\n\nHere is the admission form of ${school}. Open the PDF, tap each box and type. Then save it and send it back to us. If the boxes do not open on your phone, open the file in Google Drive or Adobe Acrobat Reader, or print it and write by hand.\n\nThe last page lists the papers to bring.${branding.school.phone ? `\n\nQuestions: ${branding.school.phone}` : ""}`;

  const canShare = typeof navigator !== "undefined" && !!navigator.canShare?.({ files: [new File(["x"], "form.pdf", { type: "application/pdf" })] });

  const run = async (what: string, job: () => Promise<string | void>) => {
    setBusy(what);
    setSaid(null);
    try {
      const text = await job();
      if (text) setSaid({ text });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return; // the share sheet was closed
      setSaid(why(error));
    } finally {
      setBusy("");
    }
  };

  const share = () => run("share", async () => {
    await navigator.share({ files: [await form()], title: `Admission form of ${school}`, text: message });
  });
  const sendEmail = () => run("email", async () => {
    const body = new FormData();
    body.append("to_email", to.trim());
    body.append("file", await form());
    await apiRequestWithRefresh("/api/v1/students/admission-form/email/", { method: "POST", body });
    return `Sent to ${to.trim()} with the form attached.`;
  });
  const whatsapp = () => {
    const chat = window.open("", "_blank"); // opened by the click itself, or the browser blocks it
    void run("whatsapp", async () => {
      saveAs(await form());
      if (chat) chat.location.href = `https://wa.me/?text=${encodeURIComponent(message)}`;
      return "The form is in your Downloads folder. In WhatsApp choose the parent, then attach that file.";
    });
  };
  const print = () => {
    const page = window.open("", "_blank");
    void run("print", async () => {
      const file = await form();
      if (!page) { saveAs(file); return "The form was downloaded. Open it to print."; }
      const url = URL.createObjectURL(file);
      page.location.href = url;
      setTimeout(() => URL.revokeObjectURL(url), 5 * 60_000);
    });
  };
  const disabled = loading || !!busy;

  return (
    <div role="dialog" aria-modal="true" aria-label="Give a parent the admission form" onClick={onClose}
      style={{ position: "fixed", inset: 0, zIndex: 10050, background: "rgba(15,23,42,0.5)", display: "grid", placeItems: "center", padding: 16 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ width: "min(560px, 100%)", maxHeight: "90vh", overflowY: "auto", background: "var(--bg-1)", borderRadius: 16, padding: 20, display: "grid", gap: 12 }}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
          <div>
            <h3 style={{ margin: 0, fontSize: 17 }}>Give a parent the admission form</h3>
            <p style={{ ...quiet, margin: "4px 0 0" }}>The parent fills it in on a phone, a computer or paper and sends it back. Then use “Scan &amp; fill” here: the answers go into the enrolment and you only check them.</p>
          </div>
          <button type="button" style={{ ...plainButton, alignSelf: "start" }} onClick={onClose}>Close</button>
        </div>

        {canShare && (
          <div style={row}>
            <strong>From this device</strong>
            <span style={quiet}>Opens your phone&apos;s share list: WhatsApp, email and others, with the form attached.</span>
            <button type="button" style={mainButton} disabled={disabled} onClick={share}>{busy === "share" ? "Preparing…" : "Share the form"}</button>
          </div>
        )}
        <form style={row} onSubmit={(e) => { e.preventDefault(); void sendEmail(); }}>
          <label style={labelStyle} htmlFor="share-form-email">Email it from the school</label>
          <input id="share-form-email" type="email" required maxLength={254} style={inputStyle} value={to} onChange={(e) => setTo(e.target.value)} placeholder="Parent's email address" />
          <button type="submit" style={canShare ? plainButton : mainButton} disabled={disabled || !to.trim()}>{busy === "email" ? "Sending…" : "Send email"}</button>
        </form>
        <div style={row}>
          <strong>WhatsApp or paper</strong>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            <button type="button" style={plainButton} disabled={disabled} onClick={whatsapp}>WhatsApp</button>
            <button type="button" style={plainButton} disabled={disabled} onClick={() => void run("save", async () => { saveAs(await form()); })}>Download</button>
            <button type="button" style={plainButton} disabled={disabled} onClick={print}>Print</button>
          </div>
        </div>
        <div aria-live="polite"><Said message={said} /></div>
      </div>
    </div>
  );
}
