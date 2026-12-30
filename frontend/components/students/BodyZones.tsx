"use client";

/** A simple front view of the body. Pressing a part starts an identification mark there; parts with a mark are filled. */
type Zone = { name: string; shape: JSX.Element };

const ZONES: Zone[] = [
  { name: "Head", shape: <path d="M80 8c-13 0-20 10-20 21h40C100 18 93 8 80 8z" /> },
  { name: "Face", shape: <path d="M60 31c0 14 8 25 20 25s20-11 20-25z" /> },
  { name: "Neck", shape: <rect x="71" y="58" width="18" height="12" rx="4" /> },
  { name: "Chest", shape: <path d="M52 72h56l-3 42H55z" /> },
  { name: "Abdomen", shape: <path d="M55 116h50l2 40H53z" /> },
  // The child faces you, so their right side is on your left.
  { name: "Right upper arm", shape: <path d="M49 73c-9 1-14 8-15 17l-3 30h13l5-32z" /> },
  { name: "Right forearm", shape: <path d="M31 122h13l-4 38H29z" /> },
  { name: "Right hand", shape: <rect x="26" y="162" width="15" height="20" rx="7" /> },
  { name: "Left upper arm", shape: <path d="M111 73c9 1 14 8 15 17l3 30h-13l-5-32z" /> },
  { name: "Left forearm", shape: <path d="M129 122h-13l4 38h11z" /> },
  { name: "Left hand", shape: <rect x="119" y="162" width="15" height="20" rx="7" /> },
  { name: "Right thigh", shape: <path d="M53 158h25l-2 54H57z" /> },
  { name: "Left thigh", shape: <path d="M82 158h25l-4 54H84z" /> },
  { name: "Right lower leg", shape: <path d="M57 214h19l-2 50H60z" /> },
  { name: "Left lower leg", shape: <path d="M84 214h19l-3 50H86z" /> },
  { name: "Right foot", shape: <path d="M60 266h14v14H52c0-8 4-12 8-14z" /> },
  { name: "Left foot", shape: <path d="M86 266h14c4 2 8 6 8 14H86z" /> },
];

export function BodyZones({ marked, chosen, onPick }: { marked: string[]; chosen: string; onPick: (zone: string) => void }) {
  const has = new Set(marked.map((place) => place.trim().toLowerCase()));
  return (
    <svg viewBox="0 0 160 288" role="group" aria-label="Body parts" style={{ display: "block", width: "100%", maxWidth: 190, margin: "0 auto" }}>
      <style>{`.body-zone{fill:var(--bg-2);stroke:var(--ink-3);stroke-width:1.2;cursor:pointer;outline:none;transition:fill .15s}
.body-zone:hover,.body-zone:focus-visible{fill:var(--pu-soft);stroke:var(--pu)}
.body-zone[data-on="mark"]{fill:var(--danger-soft);stroke:var(--danger)}.body-zone[data-on="chosen"]{fill:var(--pu-soft);stroke:var(--pu);stroke-width:2}`}</style>
      {ZONES.map(({ name, shape }) => (
        <g
          key={name} role="button" tabIndex={0} className="body-zone" aria-label={has.has(name.toLowerCase()) ? `${name}, has a mark` : name}
          data-on={chosen === name ? "chosen" : has.has(name.toLowerCase()) ? "mark" : undefined}
          onClick={() => onPick(name)}
          onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onPick(name); } }}
        >
          <title>{name}</title>
          {shape}
        </g>
      ))}
    </svg>
  );
}
