export interface HubResult {
  student_id: number;
  position?: string;
  points?: number;
  personal_contribution?: string;
  ai_response?: string;
  _student?: { full_name?: string; class_name?: string };
}

export interface HubEvent {
  id: number;
  name: string;
  date?: string;
  level?: string;
  comp_type?: string;
  status?: string;
  results?: HubResult[];
}

export const inspireHubStore: { forStudent(studentId: number | string): Promise<HubEvent[]> };
export function fromServer(event: unknown): HubEvent;
export function toServer(comp: unknown): Record<string, unknown> & { results: Array<Record<string, unknown>> };
