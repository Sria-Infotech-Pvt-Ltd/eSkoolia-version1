import { apiRequestWithRefresh } from '@/lib/api-auth';

export interface SchoolAnswer {
  reply: string;
  pages: string[];
  student_id: number | null;
}

/** An answer worked out from the school's own records, or null when it is not a question the server knows. */
export async function askSchool(q: string): Promise<SchoolAnswer | null> {
  try {
    const answer = await apiRequestWithRefresh<SchoolAnswer>('/api/v1/assistant/ask/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ q }),
      silent401: true,
    });
    return answer?.reply ? answer : null;
  } catch {
    return null; // the page and name search still work
  }
}

type Portal = 'admin' | 'teacher' | 'parent' | 'student' | 'custom';

/** Questions to tap, so nobody has to guess what can be asked. */
export function exampleQuestions(portal: Portal | undefined, can: (code: string) => boolean): string[] {
  if (portal === 'parent') return ['Fees due', 'Attendance', 'Homework', 'Timetable tomorrow', 'Next exam', 'Next holiday'];
  if (portal === 'teacher') return ['My classes today', 'Who is absent today', 'Homework to check', 'My leave balance', 'Next exam', 'Next holiday'];
  const office: [string, string][] = [
    ['Who is absent today', 'student_info.student_attendance.view'],
    ['Fees collected today', 'fees.fees_collection.view'],
    ['Fees collected this month', 'fees.fees_collection.view'],
    ['How much is overdue', 'fees.fees_due.view'],
    ['Staff on leave today', 'human_resource.apply_leave.view'],
    ['Enquiries this month', 'admin_section.admission_query.view'],
    ['How many students', 'student_info.student_list.view'],
  ];
  return [...office.filter(([, code]) => can(code)).map(([q]) => q), 'Next holiday'];
}
