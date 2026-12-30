"use client";

/**
 * One box to find a student: by name, admission number, a parent's name or a phone number. The office does not
 * have to know names and numbers by heart: what is picked brings the class, the parents and their phones along.
 */
import { useEffect, useId, useRef, useState } from "react";
import { Search } from "lucide-react";
import { HealthFlags, type HealthBrief } from "@/components/students/MedicalInfo";
import { apiRequestWithRefresh } from "@/lib/api-auth";

export interface Contact { name: string; relation: string; phone: string }
export interface FoundStudent { id: number; name: string; class_name: string; admission_no: string; contacts: Contact[]; here?: boolean; health?: HealthBrief }
export interface FoundStaff { id: number; name: string; role: string; phone: string }
export type Found = { kind: "student"; student: FoundStudent } | { kind: "staff"; staff: FoundStaff };

type Answer = { results?: FoundStudent[]; students?: FoundStudent[]; staff?: FoundStaff[]; may_search?: boolean };

export function StudentSearch({ url, onPick, label = "Find a student", placeholder = "Name, admission no., parent or phone", autoFocus }: {
  /** Ends before "?q=". */
  url: string;
  onPick: (found: Found) => void;
  label?: string;
  placeholder?: string;
  autoFocus?: boolean;
}) {
  const [text, setText] = useState("");
  const [found, setFound] = useState<Found[]>([]);
  const [state, setState] = useState<"idle" | "busy" | "done" | "failed" | "refused">("idle");
  const [at, setAt] = useState(0);
  const list = useId();
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const asked = text.trim();
    if (asked.length < 2) { setFound([]); setState("idle"); return; }
    let current = true;
    setState("busy");
    const wait = setTimeout(() => {
      apiRequestWithRefresh<Answer>(`${url}?q=${encodeURIComponent(asked)}`, { silent401: true, cache: "no-store" })
        .then((answer) => {
          if (!current) return;
          setFound([
            ...(answer.results ?? answer.students ?? []).map((student): Found => ({ kind: "student", student })),
            ...(answer.staff ?? []).map((staff): Found => ({ kind: "staff", staff })),
          ]);
          setAt(0);
          setState(answer.may_search === false ? "refused" : "done");
        })
        .catch(() => { if (current) { setFound([]); setState("failed"); } });
    }, 220);
    return () => { current = false; clearTimeout(wait); };
  }, [text, url]);

  const pick = (one: Found | undefined) => { if (one) { onPick(one); setText(""); } };
  const onKey = (event: React.KeyboardEvent) => {
    if (event.key === "Enter") { event.preventDefault(); if (state === "done") pick(found[at]); }
    if (!found.length) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const next = (at + (event.key === "ArrowDown" ? 1 : found.length - 1)) % found.length;
      setAt(next);
      box.current?.querySelectorAll('[role="option"]')[next]?.scrollIntoView({ block: "nearest" });
    }
  };

  return (
    <div className="find" ref={box}>
      <label className="find__box">
        <Search size={14} aria-hidden="true" />
        <input type="search" role="combobox" aria-label={label} aria-expanded={found.length > 0} aria-controls={list} aria-autocomplete="list" autoComplete="off"
          aria-activedescendant={found.length ? `${list}-${at}` : undefined} autoFocus={autoFocus} value={text} placeholder={placeholder}
          onChange={(e) => setText(e.target.value)} onKeyDown={onKey} />
      </label>
      {found.length > 0 && (
        <div id={list} role="listbox" aria-label="Found" className="find__list">
          {found.map((one, n) => {
            const who = one.kind === "student"
              ? { key: `s${one.student.id}`, name: one.student.name, side: one.student.class_name, under: [one.student.contacts[0] && `${one.student.contacts[0].name}, ${one.student.contacts[0].phone}`, one.student.admission_no].filter(Boolean).join(" · ") }
              : { key: `t${one.staff.id}`, name: one.staff.name, side: one.staff.role, under: one.staff.phone };
            return (
              <button key={who.key} id={`${list}-${n}`} type="button" role="option" aria-selected={n === at} tabIndex={-1} onMouseEnter={() => setAt(n)} onClick={() => pick(one)}>
                <span className="find__name"><strong>{who.name}</strong><span>{who.side}</span></span>
                <small>{who.under}</small>
                {one.kind === "student" && one.student.here && <small className="find__here">In the sick bay now</small>}
                {one.kind === "student" && <HealthFlags health={one.student.health} short />}
              </button>
            );
          })}
        </div>
      )}
      <div role="status" className="find__note">
        {state === "done" && !found.length && "Nobody found. Try another spelling or the phone number."}
        {state === "failed" && "The search did not work. Please try again."}
        {state === "refused" && "Your role cannot see the student list. Ask the admin to allow it."}
      </div>
    </div>
  );
}
