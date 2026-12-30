import type { Tone } from "@/components/common/ProfilePanel";
import type { DueStudent } from "@/lib/fees-api";

export type Tier = DueStudent["tier"];

/** How far a student's oldest unpaid fee has gone. */
export const STAGES: Record<Tier, { label: string; days: string; tone: Tone }> = {
  1: { label: "Watch", days: "1 to 15 days", tone: "warn" },
  2: { label: "Escalated", days: "16 to 30 days", tone: "warn" },
  3: { label: "Defaulter", days: "Over 30 days", tone: "bad" },
};
