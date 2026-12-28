import { apiRequestWithRefresh } from '@/lib/api-auth';

const POSITION = { Consolation: 'consolation', Participation: 'participation', 'Not Participated': 'not_participated' };

export const competitionsApi = {
  generateReviews: ({ items }) =>
    apiRequestWithRefresh('/api/v1/competitions/ai/review/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: items.map((i) => ({ ...i, position: POSITION[i.position] || i.position })) }),
    }),
};
