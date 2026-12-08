// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DecisionPanel } from './DecisionPanel';

const push = vi.fn();
const refresh = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh }) }));

const categories = [
  { id: 'c1', label: 'Repairs', meta: 'RM' },
  { id: 'c2', label: 'Stationery', meta: 'ST' },
];

function mockFetch(status = 200, body: unknown = { ok: true }) {
  const fn = vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
  vi.stubGlobal('fetch', fn);
  return fn;
}

const setup = (props: Partial<Parameters<typeof DecisionPanel>[0]> = {}) =>
  render(<DecisionPanel billId="b1" number="KB-2026-0001" level={1} needsL2={false} l2Reasons={[]} categories={categories} categoryId="c1" {...props} />);

describe('DecisionPanel', () => {
  beforeEach(() => {
    push.mockReset();
    refresh.mockReset();
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('approves straight away when no Level 2 is needed', async () => {
    const fetch = mockFetch();
    setup({ nextHref: '/approvals?id=b2' });
    await userEvent.click(screen.getByRole('button', { name: 'Approve & send to Finance' }));
    expect(fetch).toHaveBeenCalledOnce();
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('/api/bills/b1/decision');
    expect(JSON.parse(init.body)).toMatchObject({ decision: 'approve', categoryId: 'c1' });
    expect(push).toHaveBeenCalledWith('/approvals?id=b2');
  });

  it('asks for a reason before sending back, and sends the chips and comment', async () => {
    const fetch = mockFetch();
    setup();
    await userEvent.click(screen.getByRole('button', { name: 'Send back' }));
    const dialog = screen.getByRole('dialog', { name: 'Send Back To The Requester' });
    const confirm = screen.getAllByRole('button', { name: 'Send back' }).at(-1)!;
    expect(confirm).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Wrong amount' }));
    await userEvent.type(screen.getByLabelText('Comment'), 'Total is wrong');
    expect(dialog).toBeInTheDocument();
    expect(confirm).toBeEnabled();
    await userEvent.click(confirm);
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({ decision: 'send_back', reasons: ['Wrong amount'], comment: 'Total is wrong' });
  });

  it('keeps focus in the comment box while typing (dialog does not re-focus)', async () => {
    mockFetch();
    setup();
    await userEvent.click(screen.getByRole('button', { name: 'Reject' }));
    const box = screen.getByLabelText('Comment');
    await userEvent.click(box);
    await userEvent.type(box, 'Not ours');
    expect(box).toHaveFocus();
    expect(box).toHaveValue('Not ours');
  });

  it('asks for a note when Level 1 approves a bill that needs Level 2', async () => {
    mockFetch();
    setup({ needsL2: true, l2Reasons: ['over_limit'] });
    expect(screen.getByText(/above the Level 2 limit/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Approve & send to Level 2' }));
    expect(screen.getByRole('dialog', { name: 'Note For The Level 2 Approver' })).toBeInTheDocument();
  });

  it('shows the server error and stays open', async () => {
    mockFetch(409, { error: 'This bill was already decided.' });
    setup();
    await userEvent.click(screen.getByRole('button', { name: 'Reject' }));
    await userEvent.type(screen.getByLabelText('Comment'), 'Duplicate');
    await userEvent.click(screen.getByRole('button', { name: 'Reject bill' }));
    expect(await screen.findByText('This bill was already decided.')).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });
});
