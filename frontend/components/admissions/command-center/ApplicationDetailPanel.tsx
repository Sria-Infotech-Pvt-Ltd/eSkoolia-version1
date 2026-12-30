"use client";

import { useEffect, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { GraduationCap, X, Phone, MessageSquare, Clock, Pencil, ChevronDown, CheckCircle2, XCircle, AlertCircle } from "lucide-react";
import { toast } from "react-toastify";
import { apiRequestWithRefresh } from "@/lib/api-auth";
import { detailRows, errorText, logContact, moveStage, saveEnquiry, splitDescription } from "@/lib/admissionEnquiry";
import type { ApiInquiry } from "@/types/admissions";

interface Props {
  inquiry: ApiInquiry | null;
  isOpen: boolean;
  onClose: () => void;
  onOpenLog: (inquiry: ApiInquiry) => void;
  onOpenCall: (inquiry: ApiInquiry) => void;
  onOpenWA: (inquiry: ApiInquiry) => void;
  onEdit: (inquiry: ApiInquiry) => void;
  today: string;
  onReload: () => void;
  /** Missing when this person may not enrol students. */
  onConvert?: (inquiry: ApiInquiry) => void;
}

const REQUIRED_DOCS = [
  { key: "birth_cert",  label: "Birth Certificate" },
  { key: "tc",          label: "Transfer Certificate (TC)" },
  { key: "aadhar",      label: "Aadhar Card Copy" },
  { key: "photos",      label: "Passport Photos (4)" },
  { key: "report_card", label: "Previous Report Card" },
  { key: "address_proof", label: "Address Proof" },
];

const STAGE_OPTIONS = [
  { value: "new",        label: "New" },
  { value: "contacted",  label: "In Conversation" },
  { value: "visited",    label: "Decision Pending" },
  { value: "waitlisted", label: "Waitlist" },
  { value: "declined",   label: "Cold / Dropped" },
];

const STAGE_MAP: Record<string, string> = {
  new:        "bg-blue-100 text-blue-700",
  contacted:  "bg-indigo-100 text-indigo-700",
  visited:    "bg-amber-100 text-amber-700",
  enrolled:   "bg-green-100 text-green-700",
  waitlisted: "bg-purple-100 text-purple-700",
  declined:   "bg-gray-100 text-gray-500",
};

const STAGE_LABELS: Record<string, string> = {
  new: "New", contacted: "In Conversation", visited: "Decision Pending",
  enrolled: "Converted", waitlisted: "Waitlist", declined: "Cold / Dropped",
};

function getDocIcon(status: string) {
  if (status === "yes" || status === "received") return <CheckCircle2 size={13} className="text-green-500" />;
  if (status === "no" || status === "missing") return <XCircle size={13} className="text-red-400" />;
  return <AlertCircle size={13} className="text-gray-300" />;
}

function formatDate(v: string | null | undefined): string {
  if (!v) return "–";
  const d = new Date(`${v}T00:00:00`);
  if (isNaN(d.getTime())) return v;
  return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`;
}

export function ApplicationDetailPanel({ inquiry, isOpen, onClose, onOpenLog, onOpenCall, onOpenWA, onEdit, today, onReload, onConvert }: Props) {
  const [siblingBanner, setSiblingBanner] = useState(false);
  const [dupRecord, setDupRecord] = useState<ApiInquiry | null>(null);
  const [merging, setMerging] = useState(false);
  const [mergeConfirm, setMergeConfirm] = useState(false);
  const [stageOpen, setStageOpen] = useState(false);
  const [noteText, setNoteText] = useState("");
  const [noteSaving, setNoteSaving] = useState(false);
  const [localStatus, setLocalStatus] = useState<string | null>(null);
  const [localDocStatus, setLocalDocStatus] = useState<Record<string, string>>({});
  const [docSavingKey, setDocSavingKey] = useState<string | null>(null);

  // Saved values replace what was shown while saving; a note being typed stays.
  useEffect(() => { setLocalStatus(null); setLocalDocStatus(inquiry?.documents ?? {}); }, [inquiry]);
  useEffect(() => { setNoteText(""); setStageOpen(false); }, [inquiry?.id]);

  useEffect(() => {
    if (!inquiry) { setSiblingBanner(false); setDupRecord(null); return; }
    setMergeConfirm(false);
    setDupRecord(null);
    if (!inquiry.phone) return;
    apiRequestWithRefresh<{ results?: ApiInquiry[]; count?: number } | ApiInquiry[]>(
      `/api/v1/admissions/inquiries/?phone=${inquiry.phone}&active_status=1`
    )
      .then((data) => {
        const list = Array.isArray(data) ? data : (data.results ?? []);
        const others = list.filter((i) => i.id !== inquiry.id);
        // Same phone + same class = duplicate → offer merge
        const dup = others.find(
          (i) => i.school_class != null && inquiry.school_class != null && i.school_class === inquiry.school_class
        );
        // Same phone + different class = sibling
        const sibling = others.some(
          (i) => i.school_class != null && inquiry.school_class != null && i.school_class !== inquiry.school_class
        );
        setDupRecord(dup ?? null);
        setSiblingBanner(sibling && !dup);
      })
      .catch(() => {});
  }, [inquiry]);

  const handleMerge = async () => {
    if (!inquiry || !dupRecord) return;
    setMerging(true);
    try {
      await apiRequestWithRefresh(`/api/v1/admissions/inquiries/${inquiry.id}/merge/`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ source_id: dupRecord.id }),
      });
      toast.success("Enquiries merged.");
      setMergeConfirm(false);
      setDupRecord(null);
      onReload();
    } catch (error) {
      toast.error(errorText(error, "Could not merge these enquiries. Please try again."));
    } finally {
      setMerging(false);
    }
  };

  const handleStageChange = async (status: string) => {
    if (!inquiry) return;
    setStageOpen(false);
    setLocalStatus(status); // shown at once, put back if saving fails
    try {
      await moveStage(inquiry.id, status);
      onReload();
    } catch (error) {
      setLocalStatus(null);
      toast.error(errorText(error, "Could not change the stage. Please try again."));
    }
  };

  const handleDocToggle = async (docKey: string) => {
    if (!inquiry) return;
    const current = localDocStatus[docKey];
    const next = current === "received" ? "missing" : current === "missing" ? "" : "received";
    const updated = { ...localDocStatus };
    if (next === "") { delete updated[docKey]; } else { updated[docKey] = next; }
    setLocalDocStatus(updated);
    setDocSavingKey(docKey);
    try {
      await saveEnquiry({ documents: updated }, inquiry.id);
      onReload();
    } catch (error) {
      setLocalDocStatus(inquiry.documents ?? {});
      toast.error(errorText(error, "Could not save this document. Please try again."));
    } finally {
      setDocSavingKey(null);
    }
  };

  const saveNote = async () => {
    if (!inquiry || !noteText.trim()) return;
    setNoteSaving(true);
    try {
      await logContact(inquiry.id, { note: noteText.trim() });
      setNoteText("");
      onReload();
    } catch (error) {
      toast.error(errorText(error, "Could not save this note. Please try again."));
    } finally {
      setNoteSaving(false);
    }
  };

  const docStatus = localDocStatus;
  const notes = inquiry?.note || "";
  // Follow-ups saved on the Admission Query page are not part of the notes.
  const activityLines = [
    ...notes.split("\n").filter(Boolean),
    ...(inquiry?.follow_ups ?? []).filter((entry) => !notes.includes(entry.response)).map((entry) =>
      `[${new Date(entry.created_at).toLocaleString("en-IN", { dateStyle: "short", timeStyle: "short" })}] ${entry.response}${entry.note ? `: ${entry.note}` : ""}`),
  ].reverse();
  const description = splitDescription(inquiry?.description);
  const displayStatus = localStatus ?? inquiry?.status ?? "";

  return (
    <AnimatePresence>
      {isOpen && inquiry && (
        <>
          {/* Backdrop (mobile) */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-40 bg-black/30 md:hidden"
            onClick={onClose}
          />
          <motion.div
            key="detail-panel"
            initial={{ opacity: 0, x: 40 }}
            animate={{ opacity: 1, x: 0, transition: { duration: 0.3, ease: "easeOut" } }}
            exit={{ opacity: 0, x: 40, transition: { duration: 0.2 } }}
            className="fixed right-0 top-0 h-full w-full md:w-96 bg-white border-l border-gray-200 shadow-2xl z-50 flex flex-col overflow-hidden"
          >
            {/* Header */}
            <div className="flex items-start gap-3 px-4 py-4 border-b border-gray-100 flex-shrink-0">
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="text-base font-bold text-gray-900 truncate">{inquiry.full_name}</h3>
                  <span className={`text-xs font-medium px-2 py-0.5 rounded-full flex-shrink-0 ${STAGE_MAP[displayStatus] ?? "bg-gray-100 text-gray-600"}`}>
                    {STAGE_LABELS[displayStatus] ?? displayStatus}
                  </span>
                </div>
                <p className="text-xs text-gray-400 mt-0.5">
                  {inquiry.class_name_resolved && <span className="mr-2">📚 {inquiry.class_name_resolved}</span>}
                  {inquiry.assigned && <span>👤 {inquiry.assigned}</span>}
                </p>
              </div>
              <button onClick={onClose} className="p-1.5 hover:bg-gray-100 rounded-lg text-gray-400 flex-shrink-0">
                <X size={16} />
              </button>
            </div>

            {/* Duplicate merge banner */}
            {dupRecord && (
              <div className="mx-4 mt-3 px-3 py-2.5 bg-orange-50 border border-orange-200 rounded-lg text-xs text-orange-800 flex-shrink-0">
                <div className="flex items-start justify-between gap-2">
                  <span>⚠️ Duplicate found: <strong>{dupRecord.full_name}</strong> has the same phone &amp; class.</span>
                  <button
                    onClick={() => setMergeConfirm(true)}
                    className="flex-shrink-0 text-xs font-semibold text-white bg-orange-500 hover:bg-orange-600 px-2.5 py-1 rounded-lg transition-colors"
                  >
                    Merge
                  </button>
                </div>
                {mergeConfirm && (
                  <div className="mt-2 pt-2 border-t border-orange-200">
                    <p className="mb-2 font-semibold">Keep <em>this</em> enquiry and move everything from the duplicate into it? The duplicate is then deleted.</p>
                    <div className="flex gap-2">
                      <button
                        disabled={merging}
                        onClick={handleMerge}
                        className="text-xs font-semibold text-white bg-red-600 hover:bg-red-700 px-3 py-1 rounded-lg disabled:opacity-50"
                      >
                        {merging ? "Merging…" : "✓ Confirm Merge"}
                      </button>
                      <button
                        onClick={() => setMergeConfirm(false)}
                        className="text-xs font-semibold text-orange-700 bg-white border border-orange-200 px-3 py-1 rounded-lg hover:bg-orange-50"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Sibling banner */}
            {siblingBanner && (
              <div className="mx-4 mt-3 px-3 py-2 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-800 flex-shrink-0">
                ⚠️ Another active enquiry uses this phone number. It may be a sibling.
              </div>
            )}

            {/* Scrollable body */}
            <div className="flex-1 overflow-y-auto">
              {/* Quick actions */}
              <div className="px-4 py-3 border-b border-gray-50 flex flex-wrap gap-2">
                {inquiry.students?.map((student) => (
                  <p key={student.id} className="m-0 flex w-full items-center gap-1.5 rounded-lg bg-green-50 px-3 py-2 text-xs font-semibold text-green-700">
                    <GraduationCap size={14} /> Student: {student.name} ({student.admission_no})
                  </p>
                ))}
                {onConvert && (
                  <button type="button" onClick={() => onConvert(inquiry)} className={inquiry.students?.length ? "erp-btn" : "erp-btn erp-btn--primary"} style={{ width: "100%", justifyContent: "center" }}>
                    <GraduationCap size={15} /> {inquiry.students?.length ? "Enroll another child" : "Convert to Student"}
                  </button>
                )}

                {/* Move Stage: a converted enquiry stays converted */}
                {!inquiry.students?.length && <div className="relative">
                  <button
                    onClick={() => setStageOpen((v) => !v)}
                    className="flex items-center gap-1 border border-gray-200 text-gray-700 rounded-lg px-3 py-1.5 text-xs hover:bg-gray-50 transition-colors"
                  >
                    Move Stage <ChevronDown size={11} />
                  </button>
                  <AnimatePresence>
                    {stageOpen && (
                      <motion.div
                        initial={{ opacity: 0, y: 6 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: 6 }}
                        className="absolute top-full mt-1 left-0 bg-white rounded-xl shadow-lg border border-gray-100 py-1 z-20 min-w-[170px]"
                      >
                        {STAGE_OPTIONS.map((s) => (
                          <button
                            key={s.value}
                            onClick={() => handleStageChange(s.value)}
                            className={`w-full text-left px-3 py-2 text-xs hover:bg-indigo-50 hover:text-indigo-700 transition-colors ${displayStatus === s.value ? "font-semibold text-indigo-600" : "text-gray-700"}`}
                          >
                            {s.label}
                          </button>
                        ))}
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>}

                <button
                  onClick={() => onOpenLog(inquiry)}
                  className="flex items-center gap-1 border border-gray-200 text-gray-700 rounded-lg px-3 py-1.5 text-xs hover:bg-gray-50 transition-colors"
                >
                  <Clock size={11} /> Log
                </button>
                {inquiry.phone && (
                  <>
                    <button
                      onClick={() => onOpenCall(inquiry)}
                      className="flex items-center gap-1 border border-green-200 text-green-700 rounded-lg px-3 py-1.5 text-xs hover:bg-green-50 transition-colors"
                    >
                      <Phone size={11} /> Call
                    </button>
                    <button
                      onClick={() => onOpenWA(inquiry)}
                      className="flex items-center gap-1 border border-green-200 text-green-700 rounded-lg px-3 py-1.5 text-xs hover:bg-green-50 transition-colors"
                    >
                      <MessageSquare size={11} /> WhatsApp
                    </button>
                  </>
                )}
                <button
                  onClick={() => onEdit(inquiry)}
                  className="flex items-center gap-1 border border-indigo-200 text-indigo-700 rounded-lg px-3 py-1.5 text-xs hover:bg-indigo-50 transition-colors ml-auto"
                >
                  <Pencil size={11} /> Edit
                </button>
              </div>

              {/* Application details */}
              <div className="px-4 py-3 border-b border-gray-50 space-y-1.5">
                <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">Details</p>
                {inquiry.phone && (
                  <div className="flex items-center gap-2 text-sm">
                    <span className="text-gray-400 w-16 flex-shrink-0 text-xs">Phone</span>
                    <span className="text-gray-800 font-medium">{inquiry.phone}</span>
                  </div>
                )}
                {inquiry.email && (
                  <div className="flex items-center gap-2 text-sm">
                    <span className="text-gray-400 w-16 flex-shrink-0 text-xs">Email</span>
                    <span className="text-gray-800 text-xs">{inquiry.email}</span>
                  </div>
                )}
                {inquiry.source_name && (
                  <div className="flex items-center gap-2 text-sm">
                    <span className="text-gray-400 w-16 flex-shrink-0 text-xs">Source</span>
                    <span className="text-gray-800 text-xs">{inquiry.source_name}</span>
                  </div>
                )}
                {inquiry.query_date && (
                  <div className="flex items-center gap-2 text-sm">
                    <span className="text-gray-400 w-16 flex-shrink-0 text-xs">Inquiry</span>
                    <span className="text-gray-800 text-xs">{formatDate(inquiry.query_date)}</span>
                  </div>
                )}
                {inquiry.next_follow_up_date && (
                  <div className="flex items-center gap-2 text-sm">
                    <span className="text-gray-400 w-16 flex-shrink-0 text-xs">Follow-up</span>
                    <span className={`text-xs font-medium ${inquiry.next_follow_up_date < today ? "text-red-600" : "text-gray-800"}`}>
                      {formatDate(inquiry.next_follow_up_date)}
                      {inquiry.next_follow_up_date < today && " (overdue)"}
                    </span>
                  </div>
                )}
                {inquiry.lead_score !== undefined && inquiry.lead_score >= 40 && (
                  <div className="flex items-center gap-2 text-sm">
                    <span className="text-gray-400 w-16 flex-shrink-0 text-xs">Score</span>
                    <span className={`text-xs font-bold ${inquiry.lead_score >= 70 ? "text-red-600" : "text-amber-600"}`}>
                      {inquiry.lead_score >= 70 ? "🔥" : "🟡"} {inquiry.lead_score}
                    </span>
                  </div>
                )}
                {inquiry.description && (
                  <div className="mt-2 p-2 bg-gray-50 rounded-lg text-xs text-gray-600 leading-relaxed">
                    {description.message && <p className="mb-1 whitespace-pre-wrap">{description.message}</p>}
                    {detailRows(description.details).map((row) => (
                      <p key={row.label}><span className="text-gray-400">{row.label}:</span> {row.value}</p>
                    ))}
                  </div>
                )}
              </div>

              {/* Document checklist */}
              <div className="px-4 py-3 border-b border-gray-50">
                <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">Documents <span className="text-[10px] font-normal text-gray-400 ml-1">(click to toggle)</span></p>
                <div className="space-y-1.5">
                  {REQUIRED_DOCS.map((d) => {
                    const status = docStatus[d.key];
                    const isReceived = status === "yes" || status === "received";
                    const isMissing = status === "no" || status === "missing";
                    const isSaving = docSavingKey === d.key;
                    return (
                      <button
                        key={d.key}
                        onClick={() => void handleDocToggle(d.key)}
                        disabled={docSavingKey !== null}
                        className={`w-full flex items-center gap-2 text-left rounded-lg px-2 py-1.5 transition-colors ${
                          isReceived ? "bg-green-50 hover:bg-green-100" :
                          isMissing ? "bg-red-50 hover:bg-red-100" :
                          "hover:bg-gray-50"
                        } ${isSaving ? "opacity-50 cursor-wait" : "cursor-pointer"}`}
                      >
                        {getDocIcon(status)}
                        <span className={`text-xs flex-1 ${isReceived ? "text-green-800" : isMissing ? "text-red-700" : "text-gray-700"}`}>
                          {d.label}
                        </span>
                        <span className={`text-[10px] font-medium ${isReceived ? "text-green-600" : isMissing ? "text-red-500" : "text-gray-400"}`}>
                          {isReceived ? "✓ Received" : isMissing ? "✗ Missing" : "Pending"}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Activity log */}
              <div className="px-4 py-3 border-b border-gray-50">
                <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">Activity Log</p>
                {activityLines.length === 0 ? (
                  <p className="text-xs text-gray-400 italic">No activity logged yet.</p>
                ) : (
                  <div className="space-y-1.5 max-h-48 overflow-y-auto">
                    {activityLines.map((line, i) => (
                      <div key={i} className="text-xs text-gray-700 bg-gray-50 rounded-lg px-3 py-2 leading-relaxed">
                        {line}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Add note */}
              <div className="px-4 py-3">
                <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">Add Note</p>
                <textarea
                  value={noteText}
                  onChange={(e) => setNoteText(e.target.value)}
                  placeholder="Type a quick note…"
                  rows={2}
                  className="w-full border border-gray-200 rounded-lg px-3 py-2 text-xs text-gray-800 resize-none focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
                />
                <button
                  onClick={saveNote}
                  disabled={!noteText.trim() || noteSaving}
                  className="mt-2 bg-[var(--erp-primary)] text-white rounded-lg px-4 py-1.5 text-xs font-medium hover:bg-[var(--erp-primary-hover)] disabled:opacity-50 transition-colors"
                >
                  {noteSaving ? "Saving…" : "Save Note"}
                </button>
              </div>
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
