// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ReminderForm } from '@/components/homes/ReminderForm';
import type { Channel } from '@/components/notifications/model';
import { ToastProvider } from '@/components/ui';
import { pressButton } from '../press';

const mocks = vi.hoisted(() => ({
  open: vi.fn(),
  preview: vi.fn(),
  dispatch: vi.fn(),
  done: vi.fn(),
  cancel: vi.fn(),
}));
vi.mock('@/app/(manager)/notifications/actions', () => ({
  openReminder: mocks.open,
  previewReminder: mocks.preview,
  dispatchReminder: mocks.dispatch,
}));

/** Late rent of two who live together: texts only reach Dana. */
const late = (amountCents = 99_750) => {
  const to = (tenantId: string, name: string, channel: Channel) => ({
    tenantId,
    recipient: channel === 'EMAIL' ? `${tenantId}@example.com` : '+15125550142',
    subject: 'Rent for December',
    body: `Hi ${name}, $${amountCents / 100} is open. (${channel})`,
  });
  const about = { amountCents, dueDate: '2026-12-01' };
  return {
    id: 'l-2b',
    tenants: [
      { id: 'dana', name: 'Dana Das' },
      { id: 'sam', name: 'Sam Lee' },
    ],
    EMAIL: { ...about, recipients: [to('dana', 'Dana', 'EMAIL'), to('sam', 'Sam', 'EMAIL')] },
    SMS: { ...about, recipients: [to('dana', 'Dana', 'SMS')] },
  };
};
const opened = (lease: object = late(), modes = ['live', 'live']) => ({
  ok: true,
  value: { lease, channels: { EMAIL: { mode: modes[0] }, SMS: { mode: modes[1] } } },
});
const attempts = (...all: [string, string, string?][]) => ({
  ok: true,
  value: {
    attempts: all.map(([tenantId, status, errorCode]) => ({ tenantId, status, errorCode })),
  },
});
const refused = (error: string) => ({ ok: false, error });

const show = async () => {
  render(
    <ToastProvider>
      <ReminderForm lease="l-2b" done={mocks.done} cancel={mocks.cancel} />
    </ToastProvider>,
  );
  await waitFor(() => expect(letters().length).toBeGreaterThan(0));
};
const letters = () => screen.queryAllByRole<HTMLTextAreaElement>('textbox', { name: /^To / });
const to = () =>
  letters().map((field) => field.labels![0].querySelector('.field-label')!.textContent);
/** Every try, as whom it went to, its key and whether it was to go out all the same. */
const tries = () =>
  mocks.dispatch.mock.calls.map(([preview, key, again]) => [preview, typeof key, again]);
const words = (role: 'alert' | 'status') => screen.getByRole(role).textContent;
const HISTORY = '/notifications?leaseId=l-2b&view=history';

beforeEach(() => {
  vi.resetAllMocks();
  mocks.open.mockResolvedValue(opened());
  let made = 0;
  mocks.preview.mockImplementation(async () => ({
    ok: true,
    value: { id: `p${++made}`, snapshot: { amountCents: 99_750 } },
  }));
});
afterEach(cleanup);

describe('the reminder in a home’s panel', () => {
  it('asks before somebody gets another one', async () => {
    await show();
    expect(screen.queryByRole('link', { name: 'Reminders' })).toBeNull();
    mocks.dispatch.mockResolvedValueOnce(refused('REMINDER_ALREADY_DISPATCHED'));
    await pressButton('Send');
    await screen.findByText('The last reminder is less than 12 hours old.');
    // Where to see what they got.
    expect(screen.getByRole('link', { name: 'Reminders' }).getAttribute('href')).toBe(HISTORY);
    mocks.dispatch.mockResolvedValueOnce(attempts(['dana', 'ACCEPTED'], ['sam', 'ACCEPTED']));
    await pressButton('Send again');
    await screen.findByText('Reminder sent');
    expect(tries()).toEqual([
      ['p1', 'string', false],
      ['p2', 'string', true],
    ]);
    expect(mocks.done).toHaveBeenCalledOnce();
    expect(mocks.cancel).not.toHaveBeenCalled();
  });

  it('is another matter by text', async () => {
    await show();
    mocks.dispatch.mockResolvedValue(refused('REMINDER_UNCONFIRMED'));
    await pressButton('Send');
    await screen.findByText('The last reminder may have arrived.');
    await userEvent.click(screen.getByRole('radio', { name: 'Text' }));
    expect(screen.queryByRole('status')).toBeNull();
    expect(letters().map(({ value }) => value)).toEqual(['Hi Dana, $997.5 is open. (SMS)']);
    expect(screen.queryByRole('textbox', { name: 'Subject' })).toBeNull();
    await pressButton('Send');
    await waitFor(() => expect(mocks.dispatch).toHaveBeenCalledTimes(2));
    expect(tries()[1]).toEqual(['p2', 'string', false]);
    expect(mocks.preview.mock.lastCall!.slice(0, 2)).toEqual(['l-2b', 'SMS']);
  });

  it('sends the same one again when nobody knows what became of it', async () => {
    await show();
    mocks.dispatch.mockRejectedValueOnce(new Error('offline'));
    await pressButton('Send');
    await screen.findByText('No answer. Try again, it won’t go out twice.');
    mocks.dispatch.mockResolvedValueOnce(attempts(['dana', 'ACCEPTED'], ['sam', 'SENDING']));
    await pressButton('Try again');
    await screen.findByText('The last reminder is still being sent. Try again in a minute.');
    const [first, second] = mocks.dispatch.mock.calls;
    expect(second).toEqual(first);
    expect(mocks.preview).toHaveBeenCalledOnce();

    // Another letter is another reminder.
    await userEvent.type(letters()[0], ' Thanks!');
    mocks.dispatch.mockResolvedValueOnce(refused('UNRESOLVED_DISPATCH'));
    await pressButton('Try again');
    await waitFor(() => expect(mocks.dispatch).toHaveBeenCalledTimes(3));
    expect(mocks.dispatch.mock.lastCall![0]).toBe('p2');
    expect(mocks.dispatch.mock.lastCall![1]).not.toBe(first[1]);
    await screen.findByText('The last reminder is still being sent. Try again in a minute.');
    expect(mocks.done).not.toHaveBeenCalled();
  });

  it('stays open for those who didn’t get it', async () => {
    await show();
    await userEvent.type(letters()[1], ' Please call me.');
    mocks.dispatch.mockResolvedValueOnce(
      attempts(['dana', 'ACCEPTED'], ['sam', 'FAILED', 'SMTP_RECIPIENT']),
    );
    await pressButton('Send');
    await screen.findByText('The reminder to Sam Lee failed. The mail server refused the address.');
    expect(words('alert')).toContain('Sam Lee');
    expect(to()).toEqual(['To Sam Lee']);
    expect(letters()[0].value).toBe('Hi Sam, $997.5 is open. (EMAIL) Please call me.');
    // Texts don't reach Sam.
    expect(screen.queryByRole('radiogroup')).toBeNull();

    mocks.dispatch.mockResolvedValueOnce(attempts(['sam', 'UNCERTAIN']));
    await pressButton('Try again');
    await screen.findByText('The reminder to Sam Lee may not have arrived.');
    expect(mocks.preview.mock.lastCall![2].recipients).toEqual([
      {
        tenantId: 'sam',
        subject: 'Rent for December',
        body: 'Hi Sam, $997.5 is open. (EMAIL) Please call me.',
      },
    ]);
    // Whoever has read that needn't be asked.
    mocks.dispatch.mockResolvedValueOnce(attempts(['sam', 'ACCEPTED']));
    await pressButton('Send again');
    await screen.findByText('Reminder sent');
    expect(tries().map(([, , again]) => again)).toEqual([false, false, true]);
  });

  it('counts as done once somebody got it', async () => {
    await show();
    mocks.dispatch.mockResolvedValueOnce(
      attempts(['dana', 'ACCEPTED'], ['sam', 'CANCELLED', 'STALE_PREVIEW_OR_TRANSPORT']),
    );
    await pressButton('Send');
    await screen.findByText(
      'The reminder to Sam Lee was not sent. The balance or a contact changed at that moment.',
    );
    await pressButton('Cancel');
    expect([mocks.done, mocks.cancel].map(({ mock }) => mock.calls.length)).toEqual([1, 0]);
  });

  it('is written anew once the balance has changed', async () => {
    await show();
    const changed = 'The balance or a contact has changed. Read it again before you send it.';
    mocks.open.mockResolvedValue(opened(late(50_000)));
    mocks.preview.mockResolvedValue({
      ok: true,
      value: { id: 'p', snapshot: { amountCents: 50_000 } },
    });
    await pressButton('Send');
    await screen.findByText(changed);
    expect(letters()[0].value).toBe('Hi Dana, $500 is open. (EMAIL)');
    expect(mocks.dispatch).not.toHaveBeenCalled();

    // The server is the last to look.
    mocks.open.mockResolvedValue(opened(late(40_000)));
    mocks.dispatch.mockResolvedValueOnce(refused('STALE_PREVIEW'));
    await pressButton('Try again');
    await waitFor(() => expect(letters()[0].value).toBe('Hi Dana, $400 is open. (EMAIL)'));
    expect(words('alert')).toBe(changed);

    // Paid in the meantime.
    const paid = { ...late(0), EMAIL: { amountCents: 0, recipients: [] } };
    mocks.open.mockResolvedValue(opened({ ...paid, SMS: paid.EMAIL }));
    await pressButton('Try again');
    await screen.findByText('This lease no longer has an overdue balance.');
    expect(letters()).toEqual([]);
    await pressButton('Back');
    expect(mocks.done).toHaveBeenCalledOnce();
  });

  it('says so where it can’t be opened, sent or previewed', async () => {
    mocks.open.mockRejectedValueOnce(new Error('offline'));
    render(
      <ToastProvider>
        <ReminderForm lease="l-2b" done={mocks.done} cancel={mocks.cancel} />
      </ToastProvider>,
    );
    await screen.findByText('That did not work. Try again.');
    expect(screen.queryByRole('button', { name: /Send|Try again/ })).toBeNull();
    expect(screen.getByRole('link', { name: 'Reminders' }).getAttribute('href')).toBe(HISTORY);
    await pressButton('Back');
    expect(mocks.cancel).toHaveBeenCalledOnce();
    cleanup();

    await show();
    mocks.preview.mockResolvedValueOnce(refused('INVALID_REQUEST'));
    await pressButton('Send');
    await screen.findByText('Enter a subject and a message.');
    mocks.dispatch.mockResolvedValueOnce(refused('REMINDER_LIMIT'));
    await pressButton('Try again');
    await screen.findByText('Sent 10 times today. Try again tomorrow.');
    expect(mocks.open).toHaveBeenCalledTimes(2);
    await pressButton('Cancel');
    expect(mocks.cancel).toHaveBeenCalledTimes(2);
  });

  it('is only recorded in test mode', async () => {
    mocks.open.mockResolvedValue(opened(late(), ['sandbox', 'unavailable']));
    await show();
    expect(words('status')).toBe('Test mode: it is recorded, not sent.');
    mocks.dispatch.mockResolvedValue(attempts(['dana', 'MOCK_RECORDED'], ['sam', 'MOCK_RECORDED']));
    const send = screen.getByRole('button', { name: 'Send' });
    // Twice, before the form has noticed the first time.
    await act(async () => {
      send.click();
      send.click();
    });
    await screen.findByText('Reminder recorded, not sent');
    expect(mocks.dispatch).toHaveBeenCalledOnce();
    expect(screen.getByRole('link', { name: 'View' }).getAttribute('href')).toBe(HISTORY);
  });
});
