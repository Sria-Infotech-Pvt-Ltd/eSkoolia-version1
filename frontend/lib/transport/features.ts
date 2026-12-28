/**
 * Transport module feature switches.
 *
 * TRANSPORT_FEES_ENABLED - student fee / fare information inside Transport (stop and
 * pickup-point fares, allocation monthly fares, fare filters / columns / KPIs, the
 * "Transport fee collection" report, fare slabs and fee settings). Student fees are
 * managed in the separate Fees module, so this is temporarily off. Set it back to
 * true to restore everything: no fee code, API field or stored value was removed.
 * Fuel, maintenance and other vehicle operating costs are not affected by this switch.
 */
export const TRANSPORT_FEES_ENABLED = false;

/**
 * TRANSPORT_LIVE_TRACKING_ENABLED - the Live Tracking page (/transport/live). While off,
 * the route shows a "Coming Soon" placeholder and the page itself is not mounted, so its
 * 10 s GPS polling (bus-locations/live) and live map do not run. Nothing else changes:
 * GPS ingestion, auto boarding/attendance, overspeed alerts, ETA, geofencing, the shared
 * RouteMap (Pickup Points) and the backend are untouched. Set to true to restore the page.
 */
export const TRANSPORT_LIVE_TRACKING_ENABLED = false;

/** Report keys that belong to the fee feature (hidden while it is off). */
export const FEE_REPORT_KEYS = ["fee-collection"];
