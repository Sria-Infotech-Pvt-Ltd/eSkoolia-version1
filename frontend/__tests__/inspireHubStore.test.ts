import { fromServer, toServer } from '@/components/competitions/inspireHubStore';

jest.mock('@/lib/api-auth', () => ({ apiRequestWithRefresh: jest.fn() }));

describe('inspireHubStore', () => {
  const event = {
    id: 7, name: 'annual quiz', date: '2026-08-15', level: 'inter_house', comp_type: 'academic', status: 'final',
    updated_at: '2026-08-16T10:00:00Z', house_a: '3',
    results: [{ student_id: 5, position: 'Consolation', points: 3, team_role: 'Captain', _student: { club_id: '9' } }],
  };

  it('sends position codes, extra choices and the version seen', () => {
    const body = toServer(event);
    expect(body).toMatchObject({ id: 7, name: 'Annual Quiz', seen: '2026-08-16T10:00:00Z', details: { house_a: '3' } });
    expect(body.results[0]).toMatchObject({ student_id: 5, position: 'consolation', club_id: 9, details: { team_role: 'Captain' } });
  });

  it('shows position names from the server', () => {
    const shown = fromServer({ results: [{ position: 'not_participated' }, { position: '1st' }] });
    expect(shown.results?.map((r) => r.position)).toEqual(['Not Participated', '1st']);
  });
});
