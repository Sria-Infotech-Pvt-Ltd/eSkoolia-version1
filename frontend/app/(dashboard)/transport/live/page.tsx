"use client";

import { Suspense } from "react";
import { LiveTrackingPage } from "@/components/transport/live/LiveTrackingPage";
import { LiveTrackingComingSoon } from "@/components/transport/live/LiveTrackingComingSoon";
import { TRANSPORT_LIVE_TRACKING_ENABLED } from "@/lib/transport/features";

export default function TransportLiveTrackingRoute() {
  // Live Tracking is temporarily off (lib/transport/features.ts): the page is not mounted,
  // so its GPS polling and map don't run. Set the flag to true to restore it.
  if (!TRANSPORT_LIVE_TRACKING_ENABLED) return <LiveTrackingComingSoon />;
  return (
    <Suspense fallback={null}>
      <LiveTrackingPage />
    </Suspense>
  );
}
