// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  reopen: vi.fn<(leaseId: string) => Promise<unknown>>(),
  move: vi.fn<(leaseId: string, form: FormData) => Promise<unknown>>(),
  remove: vi.fn<(leaseId: string) => Promise<unknown>>(),
  refresh: vi.fn(),
}));
vi.mock('@/app/(manager)/leases/ending-actions', () => ({
  reopenEndedAction: mocks.reopen,
  changeLastDayAction: mocks.move,
  removeNoticeAction: mocks.remove,
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));

import { EditLastDay, RemoveNotice, ReopenLease } from '@/app/(manager)/leases/Ended';
import { ToastProvider } from '@/components/ui';
import { browserParts } from '../lease-editor/fixture';

const show = (part: React.ReactNode) => render(<ToastProvider>{part}</ToastProvider>);
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const asked = () => screen.getByRole('dialog');
/** Presses the button inside the dialog. The one that opened it can have the same name. */
const confirm = (name: string) => fireEvent.click(within(asked()).getByRole('button', { name }));
const lease = { leaseId: 'lease-1', placeLabel: 'Maple Court 4B' };
const plain = { draft: false, rent: false, autopay: [] };

beforeEach(() => {
  vi.resetAllMocks();
  browserParts();
  for (const action of [mocks.reopen, mocks.move, mocks.remove])
    action.mockResolvedValue({ saved: true });
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2027, 0, 25, 12) });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('reopening a lease', () => {
  it('asks first, and says what follows from it', async () => {
    show(<ReopenLease {...lease} reopen={{ ...plain, rent: true, autopay: ['Kim Lee'] }} />);
    press('Reopen lease');
    expect(asked().textContent).toContain('Reopen this lease?');
    expect(asked().textContent).toContain(
      'Maple Court 4BRent goes on from where it stopped. Autopay stays off until Kim Lee turns it on again.',
    );
    expect(mocks.reopen).not.toHaveBeenCalled();
    confirm('Reopen lease');
    expect(await screen.findByText('Lease reopened')).toBeTruthy();
    expect(mocks.reopen).toHaveBeenCalledExactlyOnceWith('lease-1');
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('says nothing more where nothing more follows', () => {
    const { rerender } = show(<ReopenLease {...lease} reopen={plain} />);
    press('Reopen lease');
    expect(asked().textContent).not.toMatch(/Rent|Autopay/);
    rerender(
      <ToastProvider>
        <ReopenLease {...lease} reopen={{ ...plain, autopay: ['Alex Rivera', 'Kim Lee'] }} />
      </ToastProvider>,
    );
    expect(asked().textContent).toContain(
      'Autopay stays off until Alex Rivera and Kim Lee turn it on again.',
    );
  });

  it('names a draft and a move-out what they are', async () => {
    show(<ReopenLease {...lease} reopen={{ ...plain, draft: true }} />);
    press('Reopen draft');
    expect(asked().textContent).toContain('Reopen this draft?');
    confirm('Reopen draft');
    expect(await screen.findByText('Draft reopened')).toBeTruthy();
    cleanup();
    show(<ReopenLease {...lease} reopen={plain} movedOut />);
    press('Undo move-out');
    expect(asked().textContent).toContain('Undo this move-out?');
    confirm('Undo move-out');
    expect(await screen.findByText('Move-out undone')).toBeTruthy();
  });

  it('keeps a refusal in view until it is asked for again', async () => {
    const message = 'Dana Das has a lease here from Jan 15, 2027.';
    mocks.reopen.mockResolvedValueOnce({ problems: {}, message });
    show(<ReopenLease {...lease} reopen={plain} />);
    press('Reopen lease');
    confirm('Reopen lease');
    expect((await screen.findByText(message)).closest('[role="alert"]')).toBeTruthy();
    expect(mocks.refresh).not.toHaveBeenCalled();
    // The answer is there a moment before the dialog can be closed.
    await waitFor(() =>
      expect(within(asked()).getByRole('button', { name: 'Reopen lease' })).toHaveProperty(
        'disabled',
        false,
      ),
    );
    confirm('Cancel');
    press('Reopen lease');
    expect(screen.queryByText(message)).toBeNull();
    mocks.reopen.mockRejectedValueOnce(new Error('offline'));
    confirm('Reopen lease');
    expect(await screen.findByText('The lease could not be saved. Try again.')).toBeTruthy();
  });
});

describe('the last day', () => {
  const days = { value: '2027-01-10', min: '2025-11-01', max: '2027-01-25' };
  const field = () => within(asked()).getByLabelText('Date') as HTMLInputElement;

  it('is changed in a small form that starts with it', async () => {
    show(<EditLastDay leaseId="lease-1" days={days} label="Last day" />);
    press('Edit last day');
    expect(screen.getByRole('dialog', { name: 'Last day' })).toBeTruthy();
    expect([field().value, field().min, field().max]).toEqual(Object.values(days));
    fireEvent.change(field(), { target: { value: '2027-01-20' } });
    confirm('Save');
    expect(await screen.findByText('Date saved')).toBeTruthy();
    const [leaseId, form] = mocks.move.mock.calls[0];
    expect([leaseId, form.get('left')]).toEqual(['lease-1', '2027-01-20']);
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('says beside the field what is wrong with it, once', async () => {
    const message = 'The next lease here started Jan 15, 2027.';
    mocks.move.mockResolvedValueOnce({ problems: { left: message }, message });
    show(
      <EditLastDay leaseId="lease-1" days={days} label="Move-out date">
        Edit date
      </EditLastDay>,
    );
    press('Edit date');
    confirm('Save');
    await waitFor(() => expect(field().getAttribute('aria-invalid')).toBe('true'));
    expect(screen.getAllByText(message)).toHaveLength(1);
    expect(mocks.refresh).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(within(asked()).getByRole('button', { name: 'Save' })).toHaveProperty(
        'disabled',
        false,
      ),
    );
    mocks.move.mockResolvedValueOnce({
      problems: {},
      message: 'The deposit statement was sent. Reopen it first.',
    });
    confirm('Save');
    expect(
      (await screen.findByText(/^The deposit statement was sent/)).closest('[role="alert"]'),
    ).toBeTruthy();
    const save = () => within(asked()).getByRole<HTMLButtonElement>('button', { name: 'Save' });
    await waitFor(() => expect(save().disabled).toBe(false));
    confirm('Cancel');
    expect(screen.queryByRole('dialog')).toBeNull();
    press('Edit date');
    expect(field().value).toBe('2027-01-10');
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('a notice', () => {
  it('is taken away once that is confirmed', async () => {
    const onDone = vi.fn();
    show(<RemoveNotice {...lease} onDone={onDone} />);
    press('Remove notice');
    expect(asked().textContent).toContain('Remove this notice?');
    expect(onDone).not.toHaveBeenCalled();
    confirm('Remove notice');
    expect(await screen.findByText('Notice removed')).toBeTruthy();
    expect(mocks.remove).toHaveBeenCalledExactlyOnceWith('lease-1');
    expect(onDone).toHaveBeenCalledOnce();
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });
});
