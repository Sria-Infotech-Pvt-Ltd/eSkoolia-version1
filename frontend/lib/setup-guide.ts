import { apiRequestWithRefresh } from "@/lib/api-auth";

/** As sent by apps/core/setup_guide.py, which reads every tick from the school's records. */
export type SetupStep = {
  key: string; title: string; why: string; href: string; may: boolean; done: boolean; have: string; left: string; optional: boolean;
  import: "students" | "staff" | null;
};
export type SetupCheck = { key: string; title: string; why: string; count: number; people: Array<{ id: number; name: string; href: string }> };
export type SetupGuide = {
  parts: Array<{ title: string; steps: SetupStep[] }>; done: number; total: number; next: string | null; checks?: SetupCheck[];
};

export const loadSetupGuide = (brief = false) =>
  apiRequestWithRefresh<SetupGuide>(`/api/v1/core/setup-guide/${brief ? "?brief=1" : ""}`, { silent401: brief });
