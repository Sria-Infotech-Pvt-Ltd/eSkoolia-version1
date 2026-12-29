"use client";

/** Who is leaving and who has left. A whole last class can be started here at once. */
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Card, Said, inputStyle, labelStyle, mainButton, plainButton, quiet, rowStyle, why } from "@/components/hr/staffProfileParts";
import { usePermissions } from "@/hooks/usePermissions";
import { apiRequestWithRefresh } from "@/lib/api-auth";
import { leavingApi, type LeavingForm, type LeavingKind, type LeavingRow } from "@/lib/api/leaving";
import { toLocalISODate } from "@/lib/local-date";
import { extractListData, type ListApiResponse } from "@/lib/pagination";
import { hasLeft, type StudentState } from "@/lib/student-status";
import { LeavingSteps } from "./LeavingSteps";

type Pupil = StudentState & { id: number; first_name: string; last_name?: string; admission_no: string; current_section_name?: string | null };
const day = (iso: string | null) => (iso ?? "").slice(0, 10).split("-").reverse().join("/");

export function StudentsLeaving() {
  const canChange = usePermissions().can("student_info.add_student.edit");
  const asked = useSearchParams()?.get("students") ?? "";
  const [tab, setTab] = useState<"open" | "finished">("open");
  const [rows, setRows] = useState<LeavingRow[] | null>(null);
  const [picked, setPicked] = useState<number[]>([]);
  const [switchOff, setSwitchOff] = useState(true);
  const [steps, setSteps] = useState<{ id: number; name: string } | null>(null);
  const [starting, setStarting] = useState(!!asked);
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; bad?: boolean } | null>(null);

  const load = useCallback(async () => {
    setRows(null);
    setPicked([]);
    try { setRows(await leavingApi.list(tab)); } catch (e) { setRows([]); setMessage(why(e)); }
  }, [tab]);
  useEffect(() => { void load(); }, [load]);

  const run = async (work: () => Promise<{ text: string; bad?: boolean }>) => {
    setBusy(true);
    setMessage(null);
    try { setMessage(await work()); await load(); } catch (e) { setMessage(why(e)); } finally { setBusy(false); }
  };
  const shown = useMemo(() => (rows ?? []).filter((r) => `${r.student_name} ${r.admission_no} ${r.class_name}`.toLowerCase().includes(search.trim().toLowerCase())), [rows, search]);
  const ready = shown.filter((r) => !r.still_open?.length);

  return (
    <div style={{ maxWidth: 940, margin: "0 auto", padding: "22px 18px" }}>
      <h1 style={{ margin: 0, fontSize: 22, color: "var(--ink-1)" }}>Leaving school</h1>
      <p style={{ ...quiet, margin: "4px 0 16px" }}>Pass-outs, transfers and students who left. Each one is settled step by step: fees, books, papers and the parent&apos;s access.</p>
      <div role="tablist" style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 14 }}>
        {(["open", "finished"] as const).map((key) => (
          <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)} style={tab === key ? mainButton : plainButton}>{key === "open" ? "In progress" : "Have left"}</button>
        ))}
        <input aria-label="Search" placeholder="Search by name, class or admission no." value={search} onChange={(e) => setSearch(e.target.value)} style={{ ...inputStyle, flex: "1 1 220px", width: "auto" }} />
        {canChange && <button type="button" onClick={() => setStarting((v) => !v)} style={plainButton}>{starting ? "Close" : "Start for a class"}</button>}
      </div>
      <Said message={message} />
      {starting && canChange && <StartForClass asked={asked.split(",").map(Number).filter(Boolean)} onDone={(m) => { setStarting(false); setTab("open"); setMessage(m); void load(); }} />}

      <Card title={tab === "open" ? "Steps in progress" : "Students who have left"} empty={rows === null ? "Loading…" : shown.length === 0 && (tab === "open" ? "Nobody is leaving at the moment." : "Nobody yet.")}>
        {tab === "open" && canChange && ready.length > 0 && (
          <div style={{ ...rowStyle, alignItems: "center" }}>
            <span style={{ display: "flex", gap: 14, flexWrap: "wrap" }}>
              <label><input type="checkbox" checked={ready.every((r) => picked.includes(r.id))} onChange={(e) => setPicked(e.target.checked ? ready.map((r) => r.id) : [])} /> All {ready.length} that are ready</label>
              <label><input type="checkbox" checked={switchOff} onChange={(e) => setSwitchOff(e.target.checked)} /> Switch off parents&apos; logins (never when another child is here)</label>
            </span>
            <button type="button" disabled={busy || !picked.length} style={{ ...mainButton, opacity: picked.length ? 1 : 0.55 }}
              onClick={() => run(async () => {
                const { finished, waiting } = await leavingApi.finishMany(picked, switchOff);
                return { text: `${finished} finished.${waiting.map((w) => ` ${w.student}: ${w.why}`).join("")}`, bad: waiting.length > 0 };
              })}>Finish {picked.length || ""}</button>
          </div>
        )}
        {shown.map((row) => (
          <div key={row.id} style={{ ...rowStyle, alignItems: "center" }}>
            <span style={{ display: "flex", gap: 10, minWidth: 0, flex: "1 1 260px" }}>
              {tab === "open" && canChange && <input type="checkbox" aria-label={`Choose ${row.student_name}`} disabled={!!row.still_open?.length} checked={picked.includes(row.id)}
                onChange={(e) => setPicked((p) => e.target.checked ? [...p, row.id] : p.filter((id) => id !== row.id))} />}
              <span>
                <strong>{row.student_name}</strong> <span style={quiet}>{row.class_name} · {row.admission_no}</span>
                <span style={{ ...quiet, display: "block" }}>
                  {row.kind_label}{row.new_school ? ` (${row.new_school})` : ""}, last day {day(row.leaving_date)}
                  {tab === "finished" ? `. Finished by ${row.finished_by_name || "-"} on ${day(row.finished_at)}` : row.still_open?.length ? `. Still to do: ${row.still_open.join("; ")}` : ". Ready to finish"}
                </span>
              </span>
            </span>
            {canChange && (tab === "open"
              ? <button type="button" onClick={() => setSteps({ id: row.student, name: row.student_name })} style={plainButton}>Continue</button>
              : <button type="button" disabled={busy} style={plainButton}
                onClick={() => { if (window.confirm(`Bring ${row.student_name} back into the school? The logins that were switched off will work again.`)) void run(async () => ({ text: (await leavingApi.comeBack(row.student)).message })); }}>Bring back</button>)}
          </div>
        ))}
      </Card>
      {steps && <LeavingSteps studentId={steps.id} studentName={steps.name} onClose={() => { setSteps(null); void load(); }} onChanged={(text) => { setSteps(null); setMessage({ text }); void load(); }} />}
    </div>
  );
}

function StartForClass({ asked, onDone }: { asked: number[]; onDone: (message: { text: string; bad?: boolean }) => void }) {
  const [classes, setClasses] = useState<Array<{ id: number; name: string }>>([]);
  const [classId, setClassId] = useState("");
  const [pupils, setPupils] = useState<Pupil[]>([]);
  const [chosen, setChosen] = useState<number[]>(asked);
  const [form, setForm] = useState<LeavingForm>({ kind: asked.length ? "transfer" : "passed_out", leaving_date: toLocalISODate(), reason: "", new_school: "" });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; bad?: boolean } | null>(null);

  useEffect(() => {
    apiRequestWithRefresh<ListApiResponse<{ id: number; name: string }>>("/api/v1/core/classes/?page_size=200").then((d) => setClasses(extractListData(d))).catch((e) => setMessage(why(e)));
  }, []);
  useEffect(() => {
    if (!classId) { setPupils([]); return; }
    let current = true;
    apiRequestWithRefresh<ListApiResponse<Pupil>>(`/api/v1/students/students/?current_class=${classId}&is_active=true&page_size=1000`)
      .then((d) => { if (!current) return; const list = extractListData(d).filter((p) => !hasLeft(p)); setPupils(list); setChosen(list.map((p) => p.id)); })
      .catch((e) => { if (current) setMessage(why(e)); });
    return () => { current = false; };
  }, [classId]);

  const start = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const { started, skipped } = await leavingApi.startMany(chosen, form);
      onDone({ text: `Started for ${started} student${started === 1 ? "" : "s"}.${skipped.length ? ` Not started: ${skipped.join(" ")}` : ""}`, bad: skipped.length > 0 });
    } catch (e) { setMessage(why(e)); setBusy(false); }
  };

  return (
    <Card title={asked.length && !classId ? `Start for the ${asked.length} student${asked.length === 1 ? "" : "s"} you chose` : "Start for a class"}>
      <form onSubmit={(e) => { e.preventDefault(); void start(); }} style={{ display: "grid", gap: 12 }}>
        <div style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))" }}>
          <label style={labelStyle}>Class
            <select value={classId} onChange={(e) => setClassId(e.target.value)} required={!asked.length} style={inputStyle}>
              <option value="">{asked.length ? "Students already chosen" : "Choose a class"}</option>
              {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          <label style={labelStyle}>Why
            <select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as LeavingKind })} style={inputStyle}>
              <option value="passed_out">Passed out</option><option value="transfer">Transfer to another school</option><option value="left">Left the school</option>
            </select>
          </label>
          <label style={labelStyle}>Last day in school
            <input type="date" required value={form.leaving_date} onChange={(e) => setForm({ ...form, leaving_date: e.target.value })} style={inputStyle} />
          </label>
          {form.kind === "left" && <label style={labelStyle}>Reason
            <input required maxLength={300} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} style={inputStyle} />
          </label>}
        </div>
        {classId && (pupils.length === 0 ? <span style={quiet}>No active students in this class.</span> : (
          <fieldset style={{ border: "1px solid var(--bd)", borderRadius: 10, padding: 12, display: "grid", gap: 6, gridTemplateColumns: "repeat(auto-fill, minmax(210px, 1fr))", maxHeight: 260, overflowY: "auto" }}>
            <legend style={quiet}>Untick anyone who stays</legend>
            {pupils.map((p) => (
              <label key={p.id} style={{ fontSize: 13, display: "flex", gap: 7 }}>
                <input type="checkbox" checked={chosen.includes(p.id)} onChange={(e) => setChosen((c) => e.target.checked ? [...c, p.id] : c.filter((id) => id !== p.id))} />
                {p.first_name} {p.last_name} {p.current_section_name ? `(${p.current_section_name})` : ""}
              </label>
            ))}
          </fieldset>
        ))}
        <Said message={message} />
        <div><button type="submit" disabled={busy || !chosen.length} style={{ ...mainButton, opacity: chosen.length ? 1 : 0.55 }}>Start the steps for {chosen.length}</button></div>
      </form>
    </Card>
  );
}
