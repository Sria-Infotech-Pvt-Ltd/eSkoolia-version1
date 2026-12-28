"use client";
/**
 * Placeholder shown at /transport/live while TRANSPORT_LIVE_TRACKING_ENABLED is off
 * (lib/transport/features.ts). Static: no data loading, polling or map.
 */
import { MapPin, Navigation, Route, Timer } from "lucide-react";
import { T, TransportPage } from "@/components/transport/ui";

const POINTS = [
  { icon: MapPin, label: "Vehicle locations" },
  { icon: Route, label: "Route progress" },
  { icon: Timer, label: "Estimated arrival times" },
];

export function LiveTrackingComingSoon() {
  return (
    <TransportPage>
      <section className="tp-card" aria-labelledby="tp-live-soon-title"
        style={{ padding: "clamp(32px, 6vw, 64px) clamp(20px, 5vw, 48px)", textAlign: "center", display: "flex", flexDirection: "column", alignItems: "center" }}>
        <div aria-hidden style={{ width: 72, height: 72, borderRadius: 999, background: T.puSoft, border: `1px solid ${T.hlBd}`, display: "grid", placeItems: "center", marginBottom: 20 }}>
          <Navigation size={30} strokeWidth={1.8} color={T.pu} />
        </div>
        <p style={{ margin: "0 0 10px", fontSize: 11, fontWeight: 700, letterSpacing: "0.12em", textTransform: "uppercase", color: T.muted }}>
          Transport · Live
        </p>
        <h1 id="tp-live-soon-title" className="tp-serif"
          style={{ margin: 0, fontSize: "clamp(28px, 4.5vw, 40px)", lineHeight: 1.15, fontWeight: 700, letterSpacing: "-0.02em", color: T.ink }}>
          Live Tracking{" "}
          <span className="tp-serif" style={{ fontStyle: "italic", fontWeight: 400, color: T.pu }}>Coming Soon</span>
        </h1>
        <p style={{ margin: "14px 0 0", fontSize: 14, lineHeight: 1.6, color: T.muted, maxWidth: 520 }}>
          Real-time school bus tracking is coming soon. You&apos;ll be able to monitor vehicle locations, route progress and estimated arrival times.
        </p>
        <ul style={{ listStyle: "none", padding: 0, margin: "24px 0 0", display: "flex", flexWrap: "wrap", justifyContent: "center", gap: 10 }}>
          {POINTS.map(({ icon: Icon, label }) => (
            <li key={label} style={{ display: "inline-flex", alignItems: "center", gap: 8, padding: "8px 14px", borderRadius: 999, background: T.hlBg, border: `1px solid ${T.hlBd}`, fontSize: 12.5, fontWeight: 600, color: T.ink2 }}>
              <Icon size={14} strokeWidth={1.9} color={T.pu} aria-hidden />
              {label}
            </li>
          ))}
        </ul>
      </section>
    </TransportPage>
  );
}
