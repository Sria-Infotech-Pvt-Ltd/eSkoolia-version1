"use client";
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { X, Pin, MoreHorizontal, GripHorizontal } from "lucide-react";
import { NOTE_COLORS, NOTE_LABELS, changeNote, deleteNote, noteLook, saveNotesNow, type Note } from "@/lib/notes";

const MIN_WIDTH = 200;
const MIN_HEIGHT = 140;
const EDGE = 8;
const TOP_BAR = 64;

const soft = (color: string, percent: number) => `color-mix(in srgb, ${color} ${percent}%, transparent)`;
const between = (value: number, low: number, high: number) => Math.min(Math.max(value, low), Math.max(low, high));

/** Where a note is shown: its own place, or the nearest one that is inside this screen. */
export function placeOnScreen(note: { position_x: number; position_y: number; width: number; height: number }, screen: { width: number; height: number }) {
  const width = between(note.width, MIN_WIDTH, screen.width - 2 * EDGE);
  const height = between(note.height, MIN_HEIGHT, screen.height - TOP_BAR - EDGE);
  return {
    width, height,
    x: between(note.position_x, EDGE, screen.width - width - EDGE),
    y: between(note.position_y, TOP_BAR, screen.height - height - EDGE),
  };
}

interface Props { note: Note; index: number; screen: { width: number; height: number }; focus?: boolean }

export function StickyNoteCard({ note, index, screen, focus }: Props) {
  const [box, setBox] = useState<ReturnType<typeof placeOnScreen> | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [sure, setSure] = useState(false);
  const [over, setOver] = useState(false);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);

  const look = noteLook(note.color);
  const shown = box ?? placeOnScreen(note, screen);
  const tilt = (index % 2 === 0 ? -1 : 1) * ((index % 3) * 0.8);

  useEffect(() => { if (focus) textRef.current?.focus(); }, [focus]);
  useEffect(() => {
    if (!menuOpen) return;
    const away = (e: PointerEvent) => { if (!cardRef.current?.contains(e.target as Node)) { setMenuOpen(false); setSure(false); } };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [menuOpen]);

  // One way of moving and resizing for mouse, pen and finger; the place is saved once, on letting go.
  const follow = (e: ReactPointerEvent, kind: "move" | "size") => {
    if (e.button !== 0 || (kind === "move" && (e.target as HTMLElement).closest("button"))) return;
    e.preventDefault();
    const start = { px: e.clientX, py: e.clientY, ...shown };
    let last = shown;
    const move = (to: PointerEvent) => {
      const dx = to.clientX - start.px;
      const dy = to.clientY - start.py;
      last = kind === "move"
        ? placeOnScreen({ position_x: start.x + dx, position_y: start.y + dy, width: start.width, height: start.height }, screen)
        : {
            ...last,
            width: between(start.width + dx, MIN_WIDTH, screen.width - start.x - EDGE),
            height: between(start.height + dy, MIN_HEIGHT, screen.height - start.y - EDGE),
          };
      setBox(last);
    };
    const done = () => {
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", done);
      document.removeEventListener("pointercancel", done);
      setBox(null);
      if (last === shown) return;
      changeNote(note.key, kind === "move"
        ? { position_x: Math.round(last.x), position_y: Math.round(last.y) }
        : { width: Math.round(last.width), height: Math.round(last.height) });
    };
    document.addEventListener("pointermove", move);
    document.addEventListener("pointerup", done);
    document.addEventListener("pointercancel", done);
  };

  const icon = { background: "none", border: "none", cursor: "pointer", padding: 2 } as const;
  const item = { width: "100%", textAlign: "left", padding: "6px 10px", border: "none", background: "none", cursor: "pointer", fontSize: 12, borderRadius: 6 } as const;
  const status = note.state === "failed" ? "Not saved yet, trying again" : note.state === "saving" ? "Saving…"
    : `Saved ${new Date(note.updated_at).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}`;

  return (
    <div
      ref={cardRef}
      role="group"
      aria-label={`Sticky note, ${NOTE_LABELS[note.color] ?? "Reminder"}`}
      className="sticky-note"
      onMouseEnter={() => setOver(true)}
      onMouseLeave={() => setOver(false)}
      style={{
        position: "fixed", left: shown.x, top: shown.y, width: shown.width, height: shown.height,
        background: look.bg, border: `1px solid ${soft(look.line, 25)}`, borderRadius: 14,
        boxShadow: "0 8px 24px rgba(15,18,34,0.12)",
        rotate: over || box ? "0deg" : `${tilt}deg`,
        zIndex: box || menuOpen ? 410 : 400,
        transition: box ? "none" : "box-shadow 0.15s, rotate 0.15s",
        userSelect: box ? "none" : "auto",
        display: "flex", flexDirection: "column",
      }}
    >
      <div
        style={{ display: "flex", alignItems: "center", gap: 4, padding: "8px 10px 4px", cursor: box ? "grabbing" : "grab", touchAction: "none" }}
        onPointerDown={(e) => follow(e, "move")}
      >
        <GripHorizontal size={12} color={look.line} strokeWidth={2} style={{ flexShrink: 0 }} />
        <div style={{ display: "flex", gap: 4, flex: 1 }}>
          {NOTE_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              title={NOTE_LABELS[c]}
              aria-label={`Colour: ${NOTE_LABELS[c]}`}
              aria-pressed={note.color === c}
              onClick={() => changeNote(note.key, { color: c })}
              style={{
                width: 12, height: 12, borderRadius: "50%", background: noteLook(c).bg, border: `1.5px solid ${noteLook(c).line}`,
                cursor: "pointer", padding: 0, transform: note.color === c ? "scale(1.3)" : "scale(1)", transition: "transform 0.15s",
              }}
            />
          ))}
        </div>
        <button type="button" title={note.pinned ? "Unpin" : "Pin to the home page"} aria-label={note.pinned ? "Unpin" : "Pin to the home page"}
          onClick={() => changeNote(note.key, { pinned: !note.pinned })} style={{ ...icon, opacity: note.pinned ? 1 : 0.4 }}>
          <Pin size={12} color={look.line} strokeWidth={2} fill={note.pinned ? look.line : "none"} />
        </button>
        <div style={{ position: "relative" }}>
          <button type="button" aria-label="More" aria-expanded={menuOpen} onClick={() => { setMenuOpen((v) => !v); setSure(false); }} style={icon}>
            <MoreHorizontal size={13} color={look.text} strokeWidth={2} />
          </button>
          {menuOpen && (
            <div style={{ position: "absolute", right: 0, top: "100%", background: "var(--bg-1)", border: "1px solid var(--bd)", borderRadius: 9, boxShadow: "var(--sh-3)", padding: 4, zIndex: 420, width: 150 }}>
              <button type="button" onClick={() => changeNote(note.key, { archived: true })} style={{ ...item, color: "var(--ink-1)" }}>Archive</button>
              <button type="button" onClick={() => (sure ? void deleteNote(note.key) : setSure(true))} style={{ ...item, color: "var(--err)" }}>
                {sure ? "Delete for good?" : "Delete"}
              </button>
            </div>
          )}
        </div>
        <button type="button" title="Put away (it stays under All notes, Archived)" aria-label="Put this note away" onClick={() => changeNote(note.key, { archived: true })} style={icon}>
          <X size={12} color={look.text} strokeWidth={2} />
        </button>
      </div>

      <textarea
        ref={textRef}
        aria-label="Note"
        placeholder="Write a note for this page…"
        maxLength={5000}
        value={note.text}
        onChange={(e) => changeNote(note.key, { text: e.target.value })}
        onBlur={() => void saveNotesNow()}
        style={{
          flex: 1, padding: "4px 12px 8px", fontSize: 12.5, lineHeight: 1.5, color: look.text, outline: "none",
          whiteSpace: "pre-wrap", wordBreak: "break-word", minHeight: 60, resize: "none", border: "none", background: "transparent", fontFamily: "inherit",
        }}
      />

      <div
        aria-hidden
        onPointerDown={(e) => follow(e, "size")}
        style={{
          position: "absolute", right: 4, bottom: 4, width: 14, height: 14, touchAction: "none",
          borderRight: `2px solid ${soft(look.line, 50)}`, borderBottom: `2px solid ${soft(look.line, 50)}`, cursor: "se-resize", borderRadius: 1,
        }}
      />

      <div style={{ padding: "0 22px 8px 10px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
        <span role="status" style={{ fontSize: 9.5, color: note.state === "failed" ? "var(--err)" : look.text, opacity: note.state === "failed" ? 1 : 0.7 }}>{status}</span>
        {note.author_initials && (
          <span style={{ width: 18, height: 18, borderRadius: "50%", background: soft(look.line, 19), color: look.text, fontSize: 9, fontWeight: 700, display: "flex", alignItems: "center", justifyContent: "center" }}>
            {note.author_initials}
          </span>
        )}
      </div>
    </div>
  );
}
