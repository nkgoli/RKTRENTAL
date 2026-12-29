// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ReminderWorkspace } from '@/components/notifications/ReminderWorkspace';
import type { Attempt, Channels, LeaseChoice, Preview } from '@/components/notifications/model';
import { ToastProvider } from '@/components/ui';
import { pressButton } from '../../press';

const mocks = vi.hoisted(() => ({
  previewReminder: vi.fn(),
  dispatchReminder: vi.fn(),
  reminderHistory: vi.fn(),
  reconcileReminder: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock('@/app/(manager)/notifications/actions', () => ({
  previewReminder: mocks.previewReminder,
  dispatchReminder: mocks.dispatchReminder,
  reminderHistory: mocks.reminderHistory,
  reconcileReminder: mocks.reconcileReminder,
}));

const snapshot = {
  asOf: '2026-10-21',
  amountCents: 85000,
  pendingCents: 10000,
  charges: [
    { id: 'rent', kind: 'RENT', dueDate: '2026-09-01', outstandingCents: 80000 },
    { id: 'fee', kind: 'LATE_FEE', dueDate: '2026-10-21', outstandingCents: 5000 },
  ],
  recipients: [
    {
      tenantId: 'tenant',
      recipient: 'synthetic@example.invalid',
      subject: 'Payment reminder',
      body: 'Synthetic original message',
    },
  ],
  excluded: [],
};
const choice: LeaseChoice = {
  id: 'lease',
  label: 'Synthetic Court · Unit 1 · Synthetic Tenant',
  tenants: [{ id: 'tenant', name: 'Synthetic Tenant' }],
  EMAIL: snapshot,
  SMS: { ...snapshot, recipients: [{ ...snapshot.recipients[0], recipient: '+15005550006' }] },
};
const cotenant = {
  tenantId: 'cotenant',
  recipient: 'cotenant@example.invalid',
  subject: 'Second',
  body: 'Second message',
};
/** Two live there. */
const shared: LeaseChoice = {
  ...choice,
  tenants: [...choice.tenants, { id: cotenant.tenantId, name: 'Synthetic Cotenant' }],
  EMAIL: { ...snapshot, recipients: [...snapshot.recipients, cotenant] },
};
const channels: Channels = {
  EMAIL: { mode: 'sandbox', message: 'Sandbox only. No delivery.' },
  SMS: { mode: 'sandbox', message: 'Sandbox only. No delivery.' },
};
const live: Channels = {
  EMAIL: { mode: 'live', message: 'Configured for sending.' },
  SMS: { mode: 'live', message: 'Configured for sending.' },
};
const preview: Preview = {
  id: 'preview',
  channel: 'EMAIL',
  createdAt: '2026-10-21T12:00:00Z',
  expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
  snapshot,
};
const attempt = (status: string, over: Partial<Attempt> = {}): Attempt => ({
  id: 'attempt',
  tenantId: 'tenant',
  recipient: 'synthetic@example.invalid',
  subject: 'Payment reminder',
  body: 'Edited synthetic message',
  status,
  provider: status === 'MOCK_RECORDED' ? 'mock' : 'smtp',
  createdAt: '2026-10-21T12:01:00Z',
  updatedAt: '2026-10-21T12:01:00Z',
  ...over,
});
const sent = (...attempts: Attempt[]): Preview => ({
  ...preview,
  dispatchedAt: '2026-10-21T12:01:00Z',
  attempts,
});
const recorded = sent(attempt('MOCK_RECORDED'));

const page = (choices = [choice], config = channels) => (
  <ToastProvider>
    <ReminderWorkspace choices={choices} channels={config} />
  </ToastProvider>
);
const mount = (choices?: LeaseChoice[], config?: Channels) => render(page(choices, config));
const letter = () =>
  screen.getByLabelText<HTMLTextAreaElement>('Message', { exact: false, selector: 'textarea' });
const subject = () => screen.getByLabelText<HTMLInputElement>('Subject');
const CONFIRM = /^Confirm (sandbox )?reminder$/;
const review = async () => {
  await pressButton('Preview reminder');
  return (await screen.findByRole('heading', { name: CONFIRM })).closest('section')!;
};
const history = () => screen.getByRole('region', { name: 'Reminder history' });
/** The button or heading that has the focus. */
const focused = (element: () => HTMLElement) =>
  waitFor(() => expect(document.activeElement).toBe(element()));
const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>('button', { name });
/** Twice, before the page has noticed the first time. */
const pressTwice = (one: HTMLButtonElement) =>
  act(async () => {
    one.click();
    one.click();
  });

beforeEach(() => {
  vi.resetAllMocks();
  window.history.replaceState(null, '', '/');
  mocks.reminderHistory.mockResolvedValue({ ok: true, value: [] });
  mocks.previewReminder.mockImplementation(async (_lease, channel, draft) => ({
    ok: true,
    value: {
      ...preview,
      channel,
      snapshot: {
        ...snapshot,
        recipients: draft.recipients.map((r: { tenantId: string }) => ({
          ...shared.EMAIL.recipients.find((original) => original.tenantId === r.tenantId),
          ...r,
        })),
      },
    },
  }));
  mocks.dispatchReminder.mockResolvedValue({ ok: true, value: recorded });
});
afterEach(cleanup);

describe('payment reminder composer (synthetic recipients only)', () => {
  it('requires lease and recipient choices when ambiguous, then previews only the explicit choice', async () => {
    const user = userEvent.setup();
    mount([shared, { ...choice, id: 'other', label: 'Synthetic Court · Unit 2' }]);
    expect((screen.getByLabelText('Lease') as HTMLSelectElement).value).toBe('');
    expect(screen.queryByRole('button', { name: 'Preview reminder' })).toBeNull();
    await user.selectOptions(screen.getByLabelText('Lease'), 'lease');
    expect(new URL(window.location.href).searchParams.get('leaseId')).toBe('lease');
    expect(button('Preview reminder').disabled).toBe(true);
    await user.click(screen.getByRole('checkbox', { name: /Synthetic Cotenant/ }));
    await review();
    expect(mocks.previewReminder).toHaveBeenCalledWith('lease', 'EMAIL', {
      recipients: [expect.objectContaining({ tenantId: 'cotenant' })],
    });
  });

  it('previews exactly what was written, sends it once, and is ready for the next', async () => {
    const user = userEvent.setup();
    mount();
    await user.clear(letter());
    await user.type(letter(), 'Edited synthetic message');
    await pressTwice(button('Preview reminder'));
    const shown = screen.getByRole('heading', { name: CONFIRM }).closest('section')!;
    expect(mocks.previewReminder).toHaveBeenCalledOnce();
    await focused(() => screen.getByRole('heading', { name: CONFIRM }));
    expect(within(shown).getByText('Edited synthetic message')).toBeTruthy();
    // Nothing is said that nobody can do anything about.
    expect(shown.textContent).not.toMatch(/expires|impossible to recall|no recipient/i);

    const answer = Promise.withResolvers<unknown>();
    mocks.dispatchReminder.mockReturnValueOnce(answer.promise);
    await pressTwice(within(shown).getByRole('button', { name: /Record sandbox test/ }));
    expect(mocks.dispatchReminder).toHaveBeenCalledExactlyOnceWith(
      'preview',
      expect.stringMatching(/^[\w-]{16,}$/),
      false,
    );
    answer.resolve({ ok: true, value: recorded });
    await screen.findByText('Reminder recorded, not sent');
    expect(screen.queryByRole('heading', { name: CONFIRM })).toBeNull();
    await focused(() => screen.getByRole('heading', { name: 'Reminder history' }));
    // It stands in the history at once, and the page needs no second visit.
    expect(within(history()).getByText('Recorded, not sent')).toBeTruthy();
    expect(within(history()).getByText('synthetic@example.invalid')).toBeTruthy();
    expect(button('Preview reminder').disabled).toBe(false);
    expect(letter().value).toBe('Edited synthetic message');
    await review();
    await user.click(button(/Record sandbox test/));
    await waitFor(() => expect(mocks.dispatchReminder).toHaveBeenCalledTimes(2));
    const [first, second] = mocks.dispatchReminder.mock.calls;
    expect(second[1]).not.toBe(first[1]);
  });

  it('supports SMS with separate contact selection and marks sandbox action explicitly', async () => {
    const user = userEvent.setup();
    mount();
    await user.click(screen.getByRole('radio', { name: 'Text message (SMS)' }));
    expect(screen.getByRole('checkbox', { name: /\+15005550006/ })).toBeTruthy();
    await review();
    expect(mocks.previewReminder).toHaveBeenCalledWith('lease', 'SMS', expect.anything());
    expect(screen.getByText(/SMS to/)).toBeTruthy();
    await user.click(button(/Record sandbox test/));
    await screen.findByText('Reminder recorded, not sent');
  });

  it.each([
    ['REMINDER_ALREADY_DISPATCHED', 'The last reminder is less than 12 hours old.'],
    ['REMINDER_UNCONFIRMED', 'The last reminder may have arrived.'],
  ])('asks before somebody gets another one, and then sends the same (%s)', async (code, words) => {
    mount();
    const shown = await review();
    mocks.dispatchReminder.mockResolvedValueOnce({ ok: false, error: code });
    await pressButton(/Record sandbox test/);
    expect((await within(shown).findByRole('status')).textContent).toBe(words);
    await focused(() => button('Send again'));
    expect(within(history()).queryByRole('article')).toBeNull();
    await pressButton('Send again');
    await screen.findByText('Reminder recorded, not sent');
    const [[id, key, first], ...later] = mocks.dispatchReminder.mock.calls;
    expect([id, first, later]).toEqual(['preview', false, [['preview', key, true]]]);
  });

  it('keeps every change, and asks for another look after each', async () => {
    mount([shared]);
    for (const name of [/Synthetic Tenant/, /Synthetic Cotenant/])
      fireEvent.click(screen.getByRole('checkbox', { name }));
    const write = (selector: string, nth: number, value: string) =>
      fireEvent.change(document.querySelectorAll(selector)[nth], { target: { value } });
    write('input[maxlength="200"]', 0, 'First subject');
    write('textarea', 0, 'First message');
    write('input[maxlength="200"]', 1, 'Another subject');
    await review();
    const draft = () => mocks.previewReminder.mock.lastCall![2].recipients;
    const theirs = { tenantId: 'cotenant', subject: 'Another subject', body: 'Second message' };
    expect(draft()).toEqual([
      { tenantId: 'tenant', subject: 'First subject', body: 'First message' },
      theirs,
    ]);
    // What was read is not what would go out any more.
    write('textarea', 0, 'Changed again');
    expect(screen.queryByRole('heading', { name: CONFIRM })).toBeNull();
    await review();
    expect(draft()).toEqual([
      { tenantId: 'tenant', subject: 'First subject', body: 'Changed again' },
      theirs,
    ]);
  });

  it('sends the same one again when nobody knows what became of it', async () => {
    mount([choice], live);
    const shown = await review();
    mocks.dispatchReminder.mockRejectedValueOnce(new Error('synthetic interruption'));
    // It may show up there.
    mocks.reminderHistory.mockResolvedValue({ ok: true, value: [sent(attempt('SENDING'))] });
    await pressButton('Send email reminder');
    expect((await within(shown).findByRole('alert')).textContent).toBe(
      'No answer. Try again, it won’t go out twice.',
    );
    await focused(() => button('Try again'));
    await within(history()).findByText('Sending');
    mocks.dispatchReminder.mockResolvedValueOnce({ ok: false, error: 'AUTH_REQUIRED' });
    await pressButton('Try again');
    await within(shown).findByText('Your session has ended. Sign in again.');
    // Still on its way: that is all there is to say.
    mocks.dispatchReminder.mockResolvedValueOnce({ ok: true, value: sent(attempt('SENDING')) });
    await pressButton('Try again');
    await within(shown).findByText('The last reminder is still being sent. Try again in a minute.');
    mocks.dispatchReminder.mockResolvedValueOnce({ ok: true, value: sent(attempt('ACCEPTED')) });
    await pressButton('Try again');
    await screen.findByText('Reminder sent');
    const [first, ...later] = mocks.dispatchReminder.mock.calls;
    expect(later).toEqual([first, first, first]);
    const [row, ...others] = within(history()).getAllByRole('article');
    expect([row.querySelector('strong')!.textContent, others]).toEqual(['Sent', []]);
  });

  it('says why it didn’t go out, and stays with it', async () => {
    mount();
    const shown = await review();
    mocks.dispatchReminder.mockResolvedValueOnce({ ok: false, error: 'REMINDER_LIMIT' });
    await pressButton(/Record sandbox test/);
    expect((await within(shown).findByRole('alert')).textContent).toBe(
      'Sent 10 times today. Try again tomorrow.',
    );
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it('stays with those it failed for', async () => {
    const user = userEvent.setup();
    mount([shared], live);
    for (const name of [/Synthetic Tenant/, /Synthetic Cotenant/])
      await user.click(screen.getByRole('checkbox', { name }));
    const boxes = () =>
      screen.getAllByRole<HTMLInputElement>('checkbox').map(({ checked }) => checked);
    await review();
    const failed = { id: 'b', tenantId: 'cotenant', recipient: cotenant.recipient };
    mocks.dispatchReminder.mockResolvedValueOnce({
      ok: true,
      value: sent(
        attempt('ACCEPTED'),
        attempt('FAILED', { ...failed, errorCode: 'SMTP_RECIPIENT' }),
      ),
    });
    await pressButton('Send email reminder');
    expect((await screen.findByRole('alert')).textContent).toBe(
      'The reminder to Synthetic Cotenant failed. The mail server refused the address.',
    );
    expect(screen.queryByText('Reminder sent')).toBeNull();
    // Whoever got it doesn't get it again.
    expect(boxes()).toEqual([false, true]);
    await focused(() => button('Preview reminder'));
    const seen = within(history()).getAllByRole('article');
    expect(seen.map(({ textContent }) => textContent)).toEqual([
      expect.stringContaining('Sent'),
      expect.stringContaining(`Failed${cotenant.recipient}`),
    ]);
    expect(seen[1].textContent).toContain('The mail server refused the address.');

    await review();
    mocks.dispatchReminder.mockResolvedValueOnce({
      ok: true,
      value: sent(attempt('UNCERTAIN', failed)),
    });
    await pressButton('Send email reminder');
    await screen.findByText('The reminder to Synthetic Cotenant may not have arrived.');
    expect(mocks.previewReminder.mock.lastCall![2].recipients).toHaveLength(1);
    expect(boxes()).toEqual([false, true]);
  });

  it('has the balance looked at again when it changed, and keeps what was written', async () => {
    const user = userEvent.setup();
    const view = mount();
    await user.clear(subject());
    await user.type(subject(), 'Synthetic edited subject');
    const changed = 'The balance or a contact has changed. Read it again before you send it.';
    const again = async (words = changed) => {
      await screen.findByText(words);
      expect(screen.getByRole('alert').textContent).toBe(words);
      expect(screen.queryByRole('heading', { name: CONFIRM })).toBeNull();
      expect(subject().value).toBe('Synthetic edited subject');
      await focused(() => button('Preview reminder'));
      expect(mocks.refresh).toHaveBeenCalledOnce();
      mocks.refresh.mockClear();
    };
    // It changed while they were writing.
    const later = { ...snapshot, amountCents: 60000 };
    mocks.previewReminder.mockResolvedValueOnce({
      ok: true,
      value: { ...preview, snapshot: later },
    });
    await pressButton('Preview reminder');
    await again();
    view.rerender(
      page([
        {
          ...choice,
          EMAIL: { ...later, recipients: [{ ...later.recipients[0], body: 'Written anew' }] },
        },
      ]),
    );
    expect(screen.getByText('$600.00')).toBeTruthy();
    expect(letter().value).toBe('Written anew');
    mocks.previewReminder.mockResolvedValue({ ok: true, value: { ...preview, snapshot: later } });

    // It changed while they were reading.
    await review();
    mocks.dispatchReminder.mockResolvedValueOnce({ ok: false, error: 'STALE_PREVIEW' });
    await pressButton(/Record sandbox test/);
    await again();

    // Nothing has changed. They only took their time.
    const over = { ...preview, snapshot: later, expiresAt: new Date(Date.now() - 1).toISOString() };
    mocks.previewReminder.mockResolvedValue({ ok: true, value: over });
    await review();
    mocks.dispatchReminder.mockResolvedValueOnce({ ok: false, error: 'STALE_PREVIEW' });
    await pressButton(/Record sandbox test/);
    await again('The preview has expired. Preview it again.');

    // A test turned into the real thing.
    const real = { ...preview, snapshot: { ...later, transport: 'smtp' } };
    mocks.previewReminder.mockResolvedValueOnce({ ok: true, value: real });
    await pressButton('Preview reminder');
    await again('The setup for emails and texts has changed. Try again.');
    expect(mocks.dispatchReminder).toHaveBeenCalledTimes(2);
  });

  it('goes on without somebody who can’t be reached any more', async () => {
    const { rerender } = mount([shared]);
    fireEvent.click(screen.getByRole('checkbox', { name: /Synthetic Tenant/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /Synthetic Cotenant/ }));
    mocks.previewReminder.mockResolvedValueOnce({ ok: false, error: 'RECIPIENT_NOT_ELIGIBLE' });
    await pressButton('Preview reminder');
    await screen.findByText('Somebody you chose can no longer be reached this way.');
    rerender(page([{ ...shared, EMAIL: { ...shared.EMAIL, recipients: [cotenant] } }]));
    await review();
    expect(mocks.previewReminder).toHaveBeenLastCalledWith('lease', 'EMAIL', {
      recipients: [expect.objectContaining({ tenantId: 'cotenant' })],
    });
  });

  it('says so where it couldn’t be previewed', async () => {
    mount();
    for (const [answer, words] of [
      [{ ok: false, error: 'NOT_OVERDUE' }, 'This lease no longer has an overdue balance.'],
      [new Error('offline'), 'That did not work. Try again.'],
    ] as const) {
      if (answer instanceof Error) mocks.previewReminder.mockRejectedValueOnce(answer);
      else mocks.previewReminder.mockResolvedValueOnce(answer);
      await pressButton('Preview reminder');
      await screen.findByText(words);
      await focused(() => button('Preview reminder'));
    }
    // It has nothing to do with another lease or channel, nor with what is written now.
    fireEvent.click(screen.getByRole('radio', { name: 'Text message (SMS)' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('explains opt-outs, invalid contacts and unconfigured channels without enabling submission', async () => {
    mount(
      [
        {
          ...choice,
          SMS: {
            ...snapshot,
            recipients: [],
            excluded: [
              { tenantId: 'tenant', reason: 'OPTED_OUT' },
              { tenantId: 'missing', reason: 'INVALID_CONTACT' },
            ],
          },
        },
      ],
      {
        ...channels,
        SMS: { mode: 'unavailable', message: 'Configure Twilio with your administrator.' },
      },
    );
    await userEvent.click(screen.getByRole('radio', { name: 'Text message (SMS)' }));
    expect(screen.getByText(/opted out · ask/)).toBeTruthy();
    expect(screen.getByText(/missing or invalid contact/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Email and text setup' }).getAttribute('href')).toBe(
      '/integrations#payment-reminders',
    );
    expect(button('Preview reminder').disabled).toBe(true);
    expect(mocks.dispatchReminder).not.toHaveBeenCalled();
  });

  it('reviews one locked lease with steps, a cancellable draft and the confirm step', async () => {
    const user = userEvent.setup();
    render(
      <ToastProvider>
        <ReminderWorkspace choices={[choice]} channels={channels} lockedLeaseId="lease" />
      </ToastProvider>,
    );
    // The lease is fixed: no picker, and the URL is never rewritten.
    expect(screen.queryByLabelText('Lease')).toBeNull();
    expect(screen.getByRole('heading', { name: /^Remind Synthetic Tenant about/ })).toBeTruthy();
    expect(screen.getByText('Sandbox · not delivered', { selector: 'strong' })).toBeTruthy();
    const steps = document.querySelector<HTMLElement>('ol.steps')!;
    expect(within(steps).getByText('Recipients').getAttribute('aria-current')).toBe('step');
    await user.clear(letter());
    await user.type(letter(), 'Draft to discard');
    await user.click(button(/^Cancel/));
    expect(letter().value).toBe('Synthetic original message');
    expect(mocks.previewReminder).not.toHaveBeenCalled();
    await user.type(letter(), ' to keep');
    await review();
    expect(screen.queryByText('Step 4 of 4 · Confirm')).toBeNull();
    expect(within(steps).getByText('Confirm').getAttribute('aria-current')).toBe('step');
    // Nothing is sent until the confirm button.
    expect(mocks.dispatchReminder).not.toHaveBeenCalled();
    expect(new URL(window.location.href).searchParams.get('leaseId')).toBeNull();
    await user.click(button('Back to edit'));
    await focused(() => button('Preview reminder'));
    expect(letter().value).toBe('Synthetic original message to keep');
  });
});

describe('the history of reminders', () => {
  it('is where somebody who came for it begins', async () => {
    mount();
    expect(document.activeElement).toBe(document.body);
    cleanup();
    render(
      <ToastProvider>
        <ReminderWorkspace choices={[choice]} channels={channels} historyFirst />
      </ToastProvider>,
    );
    await focused(() => screen.getByRole('heading', { name: 'Reminder history' }));
  });

  it('is there for a lease that is paid, and says what became of each', async () => {
    const statuses = {
      READY: 'Sending',
      SENDING: 'Sending',
      MOCK_RECORDED: 'Recorded, not sent',
      ACCEPTED: 'Sent',
      DELIVERED: 'Delivered',
      FAILED: 'Failed',
      UNCERTAIN: 'Unconfirmed',
      CANCELLED: 'Not sent',
    };
    mocks.reminderHistory.mockResolvedValue({
      ok: true,
      value: [
        sent(
          ...Object.keys(statuses).map((status) =>
            attempt(status, { id: status, providerId: `<${status}@example.invalid>` }),
          ),
        ),
      ],
    });
    mount([{ ...choice, EMAIL: { ...snapshot, amountCents: 0, charges: [] } }]);
    await screen.findByText('Unconfirmed');
    expect(screen.getByRole('heading', { name: 'All caught up' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Preview reminder' })).toBeNull();
    const rows = within(history()).getAllByRole('article');
    expect(rows.map((row) => row.querySelector('strong')!.textContent)).toEqual(
      Object.values(statuses),
    );
    // An email can't be asked about.
    expect(screen.queryByRole('button', { name: 'Check status' })).toBeNull();
  });

  it('can ask what became of a text', async () => {
    const text = (status: string, over: Partial<Attempt> = {}) =>
      attempt(status, { id: status, provider: 'twilio', providerId: `SM-${status}`, ...over });
    const rows = [text('ACCEPTED'), text('UNCERTAIN'), text('DELIVERED'), text('FAILED')];
    const lost = text('UNCERTAIN', { id: 'lost', providerId: null });
    mocks.reminderHistory.mockResolvedValue({ ok: true, value: [sent(...rows, lost)] });
    mount();
    const ask = await screen.findAllByRole('button', { name: 'Check status' });
    expect(ask).toHaveLength(2);
    mocks.reconcileReminder.mockResolvedValueOnce({
      ok: false,
      error: 'RECONCILIATION_UNAVAILABLE',
    });
    await userEvent.click(ask[1]);
    await screen.findByText('The text service didn’t answer. Try again later.');
    mocks.reconcileReminder.mockResolvedValueOnce({ ok: true, value: {} });
    mocks.reminderHistory.mockResolvedValue({ ok: true, value: [sent(text('DELIVERED'))] });
    await userEvent.click((await screen.findAllByRole('button', { name: 'Check status' }))[1]);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Check status' })).toBeNull());
    expect(mocks.reconcileReminder.mock.calls).toEqual([['UNCERTAIN'], ['UNCERTAIN']]);
  });

  it('says so when it can’t be loaded', async () => {
    mocks.reminderHistory.mockResolvedValueOnce({ ok: false, error: 'AUTH_REQUIRED' });
    mount();
    await screen.findByText('Your session has ended. Sign in again.');
    cleanup();
    mocks.reminderHistory.mockRejectedValueOnce(new Error('offline'));
    mount();
    await screen.findByText('The history could not be loaded. Try again.');
    mocks.reminderHistory.mockResolvedValue({ ok: true, value: [recorded] });
    await pressButton('Refresh history');
    await within(history()).findByText('Recorded, not sent');
    expect(screen.queryByText('The history could not be loaded. Try again.')).toBeNull();
  });
});
