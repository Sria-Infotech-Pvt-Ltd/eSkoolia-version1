"use client";

import { useState } from "react";
import { ConfirmationModal } from "@/components/common/ConfirmationModal";
import { apiRequestWithRefresh } from "@/lib/api-auth";

/** What the server says about the parent login when an enrolment is finished. */
export type EnrolmentLogins = {
  parent?: { username: string; password: string };
  share?: { parent_name: string; username: string; email: string; problem: string };
  notes?: string[];
};

type Props = {
  studentId: number;
  childName: string;
  logins: EnrolmentLogins;
  /** Called after either answer, so the enrolment can go on to the next page. */
  onDone: () => void;
};

export const hasParentNews = (logins?: EnrolmentLogins) => Boolean(logins?.share || logins?.notes?.length);

/** Shown once an enrolment is finished. Nothing is emailed unless staff say yes. */
export function ShareParentDialog({ studentId, childName, logins, onDone }: Props) {
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const { parent, share, notes = [] } = logins;
  const canSend = Boolean(share && !share.problem);

  const send = async () => {
    setSending(true);
    setError("");
    try {
      await apiRequestWithRefresh(`/api/v1/students/students/${studentId}/share-parent-dashboard/`, { method: "POST" });
      onDone();
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "The email could not be sent.");
      setSending(false);
    }
  };

  return (
    <ConfirmationModal
      isOpen
      variant="primary"
      title={canSend ? "Share parent dashboard by email?" : share ? "Parent login is ready" : "Student enrolled"}
      message={
        canSend
          ? `${childName} is enrolled. Send the parent dashboard sign-in details to ${share?.parent_name} at ${share?.email}?`
          : `${childName} is enrolled. ${share?.problem ?? ""}`.trim()
      }
      details={
        <>
          {share && (
            <span style={{ display: "block" }}>
              Username: <strong>{share.username}</strong>
              {parent ? <> &middot; First password: <strong>{parent.password}</strong> (shown only once)</> : " (the login this parent already has)"}
            </span>
          )}
          {notes.map((note) => <span key={note} style={{ display: "block", marginTop: 6 }}>{note}</span>)}
          {share && <span style={{ display: "block", marginTop: 6 }}>You can share it again later from Login Permission.</span>}
          {error && <span role="alert" style={{ display: "block", marginTop: 6, color: "var(--err)" }}>{error}</span>}
        </>
      }
      confirmLabel={canSend ? "Yes, send" : "Continue"}
      cancelLabel="Not now"
      hideCancel={!canSend}
      loadingLabel="Sending..."
      isConfirming={sending}
      onConfirm={canSend ? () => void send() : onDone}
      onCancel={onDone}
    />
  );
}
