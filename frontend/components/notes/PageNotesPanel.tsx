"use client";
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { StickyNote, ChevronDown, ChevronUp } from "lucide-react";
import { loadNotes, saveNotesNow, useNotes } from "@/lib/notes";
import { StickyNoteCard } from "./StickyNoteCard";

/** The notes left on this page. They are there again whenever the person comes back to it. */
export function PageNotesPanel() {
  const pathname = usePathname();
  const { notes } = useNotes();
  const [expanded, setExpanded] = useState(true);
  const [screen, setScreen] = useState<{ width: number; height: number } | null>(null);
  const [newest, setNewest] = useState<string | null>(null);

  useEffect(() => {
    const measure = () => setScreen({ width: window.innerWidth, height: window.innerHeight });
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);

  useEffect(() => {
    const added = (e: Event) => { setExpanded(true); setNewest((e as CustomEvent<string>).detail); };
    // Leaving the page or the tab sends what was just typed; coming back shows what was written elsewhere.
    const seen = () => { if (document.visibilityState === "hidden") void saveNotesNow(true); else void loadNotes(); };
    const leaving = () => { void saveNotesNow(true); };
    window.addEventListener("eskoolia:note-added", added);
    document.addEventListener("visibilitychange", seen);
    window.addEventListener("pagehide", leaving);
    return () => {
      window.removeEventListener("eskoolia:note-added", added);
      document.removeEventListener("visibilitychange", seen);
      window.removeEventListener("pagehide", leaving);
    };
  }, []);

  useEffect(() => () => { void saveNotesNow(); }, [pathname]);

  const here = notes.filter((n) => n.route === pathname && !n.archived);
  if (!here.length || !screen) return null;

  return (
    <>
      <button
        type="button"
        aria-expanded={expanded}
        title={expanded ? "Hide the notes on this page" : "Show the notes on this page"}
        onClick={() => setExpanded((v) => !v)}
        style={{
          position: "fixed", right: 88, bottom: "calc(22px + var(--page-footer-height, 0px))", zIndex: 450,
          display: "flex", alignItems: "center", gap: 6, background: "var(--bg-1)", border: "1px solid var(--bd)",
          borderRadius: 24, padding: "6px 14px", boxShadow: "var(--sh-2)", cursor: "pointer", transition: "all 0.15s",
          fontSize: 12, fontWeight: 600, color: "var(--ink-1)",
        }}
        onMouseEnter={(e) => { e.currentTarget.style.borderColor = "var(--pu)"; e.currentTarget.style.boxShadow = "var(--sh-3)"; }}
        onMouseLeave={(e) => { e.currentTarget.style.borderColor = "var(--bd)"; e.currentTarget.style.boxShadow = "var(--sh-2)"; }}
      >
        <StickyNote size={13} color="var(--note-yellow-line)" strokeWidth={2} />
        <span>{here.length} note{here.length !== 1 ? "s" : ""}</span>
        {expanded ? <ChevronDown size={12} color="var(--ink-3)" /> : <ChevronUp size={12} color="var(--ink-3)" />}
      </button>
      {expanded && here.map((note, i) => <StickyNoteCard key={note.key} note={note} index={i} screen={screen} focus={note.key === newest} />)}
    </>
  );
}
