"use client";

/** Adds or changes one entry of the school calendar: a day off, or an event on a working day.
 *  Nothing is fixed to one region or one kind of school: names, dates and kinds are the school's own. */
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { apiRequestWithRefresh } from "@/lib/api-auth";
import { CALENDAR_API, type CalendarEntry } from "@/lib/api/calendar";
import { extractListData, type ListApiResponse } from "@/lib/pagination";

const DAY_OFF_TYPES = [["public", "Public holiday"], ["national", "National"], ["religious", "Religious / Festival"], ["school", "Declared by the school"], ["other", "Other"]];
/** Only to start with; the school's own words come first once it has used some. */
const STARTER_KINDS = ["Sports", "Cultural", "Competition", "Celebration", "Meeting", "Trip", "Workshop"];
const REMINDERS = [[0, "No reminder"], [1, "1 day before"], [2, "2 days before"], [3, "3 days before"], [7, "1 week before"], [14, "2 weeks before"]] as const;

const field = { width: "100%", minHeight: 38, padding: "8px 11px", borderRadius: 10, border: "1px solid var(--bd-2)", background: "var(--bg-1)", color: "var(--ink-1)", fontSize: 13.5 } as const;
const words = { display: "grid", gap: 4, fontSize: 12, fontWeight: 600, color: "var(--ink-2)" } as const;
const chip = (on: boolean) => ({ padding: "6px 12px", borderRadius: 999, fontSize: 12.5, fontWeight: 600, cursor: "pointer", border: `1px solid ${on ? "var(--pu)" : "var(--bd-2)"}`, background: on ? "var(--pu-soft)" : "var(--bg-1)", color: on ? "var(--pu)" : "var(--ink-2)" });

/** The first thing the server found wrong, in words. */
export function problemText(problem: unknown): string {
  const text = problem instanceof Error ? problem.message : "";
  try {
    const answer = JSON.parse(text) as { message?: string; errors?: Record<string, string[]>; error?: { message?: string; field_errors?: Record<string, string[]> } };
    const fields = answer.errors ?? answer.error?.field_errors;
    const first = fields && Object.values(fields)[0];
    return (Array.isArray(first) && first[0]) || answer.error?.message || answer.message || "It could not be saved.";
  } catch {
    return text || "It could not be saved. Please try again.";
  }
}

interface Props {
  /** The entry to change; without it a new one is added. */
  entry?: CalendarEntry | null;
  date?: string;
  yearId?: number | null;
  dayOff?: boolean;
  onClose: () => void;
  onSaved: (message: string) => void;
  onRemove?: () => void;
}

export function EventEditor({ entry, date = "", yearId, dayOff = false, onClose, onSaved, onRemove }: Props) {
  const [form, setForm] = useState({
    name: entry?.name ?? "", date: entry?.date ?? date, end_date: entry?.end_date ?? "", is_day_off: entry?.is_day_off ?? dayOff,
    holiday_type: entry?.holiday_type ?? (dayOff ? "public" : "school"), category: entry?.category ?? "", description: entry?.description ?? "",
    start_time: entry?.start_time?.slice(0, 5) ?? "", end_time: entry?.end_time?.slice(0, 5) ?? "", classes: entry?.classes ?? [],
    audience: entry?.audience ?? "all", remind_days: entry?.remind_days ?? 0,
  });
  const [tell, setTell] = useState<string[]>([]);
  const [kinds, setKinds] = useState<string[]>([]);
  const [classes, setClasses] = useState<{ id: number; name: string }[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const set = (change: Partial<typeof form>) => setForm((now) => ({ ...now, ...change }));

  useEffect(() => {
    apiRequestWithRefresh<string[]>(`${CALENDAR_API}categories/`, { silent401: true }).then(setKinds).catch(() => {});
    apiRequestWithRefresh<ListApiResponse<{ id: number; name: string }>>("/api/v1/core/classes/?page_size=200", { silent401: true })
      .then((answer) => setClasses(extractListData(answer))).catch(() => {});
  }, []);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (form.end_date && form.end_date < form.date) { setError("The last day cannot be before the first day."); return; }
    setSaving(true);
    setError("");
    try {
      const answer = await apiRequestWithRefresh<{ message?: string }>(entry ? `${CALENDAR_API}${entry.id}/` : CALENDAR_API, {
        method: entry ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...form, end_date: form.end_date || null, start_time: form.start_time || null, end_time: form.end_time || null,
          holiday_type: form.is_day_off ? form.holiday_type : "school", classes: form.is_day_off ? [] : form.classes,
          ...(yearId && !entry ? { academic_year: yearId } : {}), ...(tell.length ? { tell } : {}),
        }),
      });
      onSaved([answer?.message ?? "Saved.", tell.length ? "The message is on its way." : ""].filter(Boolean).join(" "));
    } catch (problem) {
      setError(problemText(problem));
      setSaving(false);
    }
  };

  const row = (children: ReactNode) => <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 12 }}>{children}</div>;
  const people = form.audience === "staff_only" ? "staff" : "parents";

  return (
    <div role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget && !saving) onClose(); }}
      style={{ position: "fixed", inset: 0, zIndex: 1000, background: "rgba(15,18,34,0.45)", display: "grid", placeItems: "center", padding: 16 }}>
      <form onSubmit={(e) => void save(e)} role="dialog" aria-modal="true" aria-label={entry ? "Change calendar entry" : "Add to the calendar"}
        onKeyDown={(e) => { if (e.key === "Escape" && !saving) onClose(); }}
        style={{ width: "100%", maxWidth: 560, maxHeight: "92vh", overflowY: "auto", background: "var(--bg-1)", borderRadius: 16, boxShadow: "var(--sh-1)", padding: "20px 22px", display: "grid", gap: 14 }}>
        <h2 style={{ margin: 0, fontSize: 17, fontWeight: 700, color: "var(--ink-1)" }}>{entry ? "Change calendar entry" : "Add to the calendar"}</h2>

        <div role="group" aria-label="Is there school on this day?" style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          <button type="button" aria-pressed={!form.is_day_off} style={chip(!form.is_day_off)} onClick={() => set({ is_day_off: false })}>Event, school is open</button>
          <button type="button" aria-pressed={form.is_day_off} style={chip(form.is_day_off)} onClick={() => set({ is_day_off: true, holiday_type: form.holiday_type === "school" && !entry ? "public" : form.holiday_type })}>Holiday, no school</button>
        </div>

        <label style={words}>Name
          <input required minLength={2} maxLength={120} autoFocus value={form.name} onChange={(e) => set({ name: e.target.value })} style={field} placeholder={form.is_day_off ? "Name of the holiday" : "Name of the event"} />
        </label>
        {row(<>
          <label style={words}>First day<input required type="date" value={form.date} onChange={(e) => set({ date: e.target.value })} style={field} /></label>
          <label style={words}>Last day (if more than one)<input type="date" min={form.date || undefined} value={form.end_date} onChange={(e) => set({ end_date: e.target.value })} style={field} /></label>
        </>)}

        {form.is_day_off ? (
          <label style={words}>Type
            <select value={form.holiday_type} onChange={(e) => set({ holiday_type: e.target.value })} style={field}>
              {DAY_OFF_TYPES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
        ) : (
          <>
            {row(<>
              <label style={words}>Starts at<input type="time" value={form.start_time} onChange={(e) => set({ start_time: e.target.value })} style={field} /></label>
              <label style={words}>Ends at<input type="time" value={form.end_time} onChange={(e) => set({ end_time: e.target.value })} style={field} /></label>
              <label style={words}>Kind of event
                <input list="calendar-kinds" maxLength={60} value={form.category} onChange={(e) => set({ category: e.target.value })} style={field} placeholder="Your own word" />
                <datalist id="calendar-kinds">{(kinds.length ? kinds : STARTER_KINDS).map((kind) => <option key={kind} value={kind} />)}</datalist>
              </label>
            </>)}
            {classes.length > 0 && (
              <div style={words}>For
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                  <button type="button" aria-pressed={!form.classes.length} style={chip(!form.classes.length)} onClick={() => set({ classes: [] })}>Whole school</button>
                  {classes.map((c) => {
                    const on = form.classes.includes(c.id);
                    return <button key={c.id} type="button" aria-pressed={on} style={chip(on)} onClick={() => set({ classes: on ? form.classes.filter((id) => id !== c.id) : [...form.classes, c.id] })}>{c.name}</button>;
                  })}
                </div>
              </div>
            )}
          </>
        )}

        <label style={words}>What families should know
          <textarea rows={3} maxLength={1000} value={form.description} onChange={(e) => set({ description: e.target.value })} style={{ ...field, resize: "vertical" }} placeholder="Dress, what to bring, where to meet" />
        </label>
        {row(<>
          <label style={words}>Shown to
            <select value={form.audience} onChange={(e) => set({ audience: e.target.value as "all" | "staff_only" })} style={field}>
              <option value="all">Parents and staff</option><option value="staff_only">Staff only</option>
            </select>
          </label>
          <label style={words}>Reminder
            <select value={form.remind_days} onChange={(e) => set({ remind_days: Number(e.target.value) })} style={field}>
              {REMINDERS.map(([days, label]) => <option key={days} value={days}>{label}</option>)}
            </select>
          </label>
        </>)}
        <div style={words}>Tell the {people} now
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            {[["push", "In the app"], ["email", "Email"], ["sms", "SMS"]].map(([way, label]) => (
              <label key={way} style={{ ...chip(tell.includes(way)), display: "inline-flex", gap: 6, alignItems: "center" }}>
                <input type="checkbox" checked={tell.includes(way)} onChange={(e) => setTell((now) => (e.target.checked ? [...now, way] : now.filter((w) => w !== way)))} />{label}
              </label>
            ))}
          </div>
        </div>

        {error && <p role="alert" style={{ margin: 0, fontSize: 13, color: "var(--danger)", background: "var(--danger-soft)", padding: "8px 12px", borderRadius: 8 }}>{error}</p>}
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          {onRemove && <button type="button" onClick={onRemove} disabled={saving} style={{ ...chip(false), padding: "9px 16px", borderRadius: 10, marginRight: "auto", color: "var(--danger)" }}>Remove</button>}
          <button type="button" onClick={onClose} disabled={saving} style={{ ...chip(false), padding: "9px 16px", borderRadius: 10 }}>Cancel</button>
          <button type="submit" disabled={saving} style={{ padding: "9px 18px", borderRadius: 10, border: "none", background: "var(--pu)", color: "#fff", fontSize: 13.5, fontWeight: 600, cursor: saving ? "wait" : "pointer", opacity: saving ? 0.7 : 1 }}>{saving ? "Saving\u2026" : "Save"}</button>
        </div>
      </form>
    </div>
  );
}
