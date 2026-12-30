"use client";

import { useState } from "react";
import { createExamType, ExamsApiError } from "@/hooks/useExamsApi";
import s from "./setup.module.css";

const USUAL = ["Unit Test 1", "Quarterly", "Half Yearly", "Unit Test 2", "Pre-Board", "Annual"];

/** A name is all a new exam needs; the rest is filled in from the last one. */
export function NewExam({ taken, onMade, onClose }: { taken: string[]; onMade: (id: number) => void; onClose?: () => void }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const free = USUAL.filter((one) => !taken.some((title) => title.toLowerCase().startsWith(one.toLowerCase())));

  const make = async () => {
    setBusy(true);
    setProblem("");
    try {
      onMade((await createExamType({ title: name.trim(), counts_to_average: false })).id);
    } catch (e) {
      setProblem(e instanceof ExamsApiError ? e.message : "The exam was not added. Please try again.");
      setBusy(false);
    }
  };

  return (
    <form className={s.panel} onSubmit={(e) => { e.preventDefault(); if (name.trim() && !busy) void make(); }}>
      <div className={s.panelHead}>
        <h2>New exam</h2>
        <p className={s.hint}>Give it a name. Classes, subjects and marks are filled in for you.</p>
      </div>
      <div className={s.row}>
        <input autoFocus className={s.input} style={{ flex: "1 1 220px", maxWidth: 360 }} value={name} maxLength={120} aria-label="Name of the exam" placeholder="For example: Unit Test 3" onChange={(e) => setName(e.target.value)} />
        <button type="submit" className="erp-btn erp-btn--primary" disabled={!name.trim() || busy}>{busy ? "Adding…" : "Add exam"}</button>
        {onClose && <button type="button" className="erp-btn" onClick={onClose}>Cancel</button>}
        {free.map((one) => <button key={one} type="button" className={s.chip} onClick={() => setName(one)}>{one}</button>)}
      </div>
      {problem && <p className={s.bad} role="alert" style={{ marginTop: 10 }}>{problem}</p>}
    </form>
  );
}
