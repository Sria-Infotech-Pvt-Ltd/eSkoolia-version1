/**
 * BUG-28 follow-up: the section header counts distinct subjects, a subject counts as
 * having a teacher when at least one of its rows has a real teacher id, and an empty
 * section reads "No subjects".
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { StaffAssignmentPanels } from '@/components/academics/StaffAssignmentPanels';

type Row = Record<string, unknown>;
let subjectRows: Row[] = [];

jest.mock('@/lib/api-auth', () => {
  const respond = (path: string) => {
    let body: unknown = [];
    if (path.includes('academic-years')) body = [{ id: 1, name: '2025-2026', is_current: true }];
    else if (path.includes('core/classes')) body = [{ id: 1, name: 'Grade 5', numeric_order: 5 }];
    else if (path.includes('core/sections')) body = [{ id: 1, school_class: 1, name: 'B' }];
    else if (path.includes('staff/teachers')) body = [{ id: 5, full_name: 'Ravi Kumar' }];
    else if (path.includes('subject-assignments')) body = subjectRows;
    return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body), blob: async () => new Blob() };
  };
  return {
    ...jest.requireActual('@/lib/api-auth'),
    apiRequestWithRefreshResponse: async (path: string) => respond(path),
    apiRequestWithRefresh: async (path: string) => respond(path).json(),
  };
});

const row = (id: number, subjectId: number | null, name: string, teacherId: unknown): Row => ({
  id, class_id: 1, section_id: 1, subject_id: subjectId, subject_name: name,
  teacher_id: teacherId, teacher_name: '', academic_year_id: 1, is_optional: false,
});

beforeEach(() => {
  window.scrollTo = () => undefined;
  Element.prototype.scrollIntoView = () => undefined;
});

describe('BUG-28 distinct subjects with teachers', () => {
  it('counts a subject once across rows and only real teacher ids as assigned', async () => {
    subjectRows = [
      row(1, 10, 'Mathematics', 5),     // Mathematics: one row with a teacher...
      row(2, 10, 'Mathematics', null),  // ...and one without: still has a teacher, counted once
      row(3, 11, 'English', undefined), // missing teacher id
      row(4, 12, 'Science', null),
      row(5, null, 'Art', ''),          // no subject id: identified by name; empty teacher id
      row(6, null, 'art', null),        // same subject by name
    ];
    render(<StaffAssignmentPanels />);
    fireEvent.click(await screen.findByText('Grade 5'));
    expect(await screen.findByText(/1 of 4 subjects have teachers/)).toBeInTheDocument();
  });

  it('uses the singular for one subject', async () => {
    subjectRows = [row(1, 10, 'Mathematics', 5), row(2, 10, 'Mathematics', 5)];
    render(<StaffAssignmentPanels />);
    fireEvent.click(await screen.findByText('Grade 5'));
    expect(await screen.findByText(/1 of 1 subject has a teacher/)).toBeInTheDocument();
  });

  it('shows "No subjects" for a section without subjects', async () => {
    subjectRows = [];
    render(<StaffAssignmentPanels />);
    fireEvent.click(await screen.findByText('Grade 5'));
    expect(await screen.findByText(/\| No subjects/)).toBeInTheDocument();
  });
});
