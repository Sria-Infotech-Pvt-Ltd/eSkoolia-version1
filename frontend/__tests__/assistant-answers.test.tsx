import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AIBot } from '@/components/AIBot';
import { BotText } from '@/components/aibot/BotText';
import { exampleQuestions } from '@/lib/bot/askSchool';

const push = jest.fn();
let portal = 'admin';
let codes: string[] = [];
const ask = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
jest.mock('@/hooks/usePermissions', () => ({ usePermissions: () => ({ me: { portal_type: portal }, can: (c: string) => codes.includes(c), hasFeature: () => true }) }));
jest.mock('@/hooks/useVisiblePages', () => {
  const page = (label: string, path: string) => ({ modId: 'x', label, path, icon: () => null, bg: '', ic: '' });
  const pages = [page('Fee Summary', '/parent/fees'), page('Attendance', '/parent/attendance'), page('Student List', '/students/list')];
  return { useVisiblePages: () => pages };
});
jest.mock('@/lib/bot/todosApi', () => ({ listTodos: () => Promise.resolve([]) }));
jest.mock('@/lib/bot/telemetry', () => ({ logBotQuery: jest.fn() }));
jest.mock('@/lib/api-auth', () => ({ apiRequestWithRefresh: (_path: string, options: { body: string }) => ask(JSON.parse(options.body).q) }));

async function type(text: string) {
  fireEvent.change(screen.getByPlaceholderText(/Ask/), { target: { value: text } });
  await act(async () => { fireEvent.keyDown(screen.getByPlaceholderText(/Ask/), { key: 'Enter' }); });
}

beforeAll(() => { global.fetch = jest.fn(() => Promise.reject(new Error('offline'))) as jest.Mock; Element.prototype.scrollIntoView = jest.fn(); });
beforeEach(() => { ask.mockReset().mockResolvedValue({ reply: '', pages: [], student_id: null }); portal = 'admin'; codes = []; });

it('shows bold, italics and line breaks, never the marks or HTML', () => {
  const { container } = render(<BotText text={'✅ **Ravi** marked\n_Reason: fever_\nsnake_case_name <b>x</b>'} />);
  expect(container.querySelector('strong')).toHaveTextContent('Ravi');
  expect(container.querySelector('em')).toHaveTextContent('Reason: fever');
  expect(container).toHaveTextContent('snake_case_name <b>x</b>');
  expect(container.textContent).not.toContain('**');
});

it('answers a parent and links only to pages they have', async () => {
  portal = 'parent';
  ask.mockResolvedValue({ reply: '**Ravi**: nothing is overdue.', pages: ['/parent/fees', '/fees/collection'], student_id: null });
  render(<AIBot />);
  fireEvent.click(screen.getByLabelText('Open AI assistant'));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Fees due' })); });
  expect(ask).toHaveBeenCalledWith('Fees due');
  expect(await screen.findByText(': nothing is overdue.')).toBeInTheDocument();
  expect(screen.getAllByRole('link').map(l => l.getAttribute('href'))).toEqual(['/parent/fees']);
});

it('sends a parent to the absence page instead of the office form', async () => {
  portal = 'parent';
  render(<AIBot />);
  fireEvent.click(screen.getByLabelText('Open AI assistant'));
  await type('my child is sick today');
  await waitFor(() => expect(screen.getByRole('link')).toHaveAttribute('href', '/parent/attendance'));
  expect(screen.queryByText('Let me help you log this absence.')).not.toBeInTheDocument();
});

it('looks up a name in a teacher\'s own classes and suggests questions when nothing fits', async () => {
  portal = 'teacher';
  render(<AIBot />);
  fireEvent.click(screen.getByLabelText('Open AI assistant'));
  await type('Zubin Qadir');
  await waitFor(() => expect(ask).toHaveBeenLastCalledWith('report of Zubin Qadir'));
  expect(await screen.findByText(/I don't have an answer/)).toBeInTheDocument();
});

it('offers the office only questions its permissions cover', () => {
  expect(exampleQuestions('admin', c => c === 'fees.fees_due.view')).toEqual(['How much is overdue', 'Next holiday']);
});
