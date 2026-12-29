// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const actions = vi.hoisted(() => ({
  loadDepositAction: vi.fn(),
  saveDeductionAction: vi.fn(),
  removeDeductionAction: vi.fn(),
  saveAmountAction: vi.fn(),
  saveOwnAddressAction: vi.fn(),
  saveForwardingAction: vi.fn(),
  saveNoteAction: vi.fn(),
  saveDueAction: vi.fn(),
  sendStatementAction: vi.fn(),
  emailStatementAction: vi.fn(),
  reopenStatementAction: vi.fn(),
}));
const server = vi.hoisted(() => ({
  load: vi.fn(),
  tenant: vi.fn(),
  session: vi.fn(),
  mode: 'live',
}));
const refresh = vi.hoisted(() => vi.fn());
vi.mock('@/components/deposit/actions', () => actions);
vi.mock('@/lib/deposits/load', () => ({
  loadDeposit: server.load,
  loadTenantDeposit: server.tenant,
}));
vi.mock('@/lib/mail/channel', () => ({ sessionChannel: async () => ({ mode: server.mode }) }));
vi.mock('@/lib/auth/access', () => ({
  requireArea: async () => server.session('MANAGER'),
  requireTenantRole: async () => server.session('TENANT'),
}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('not found');
  },
  usePathname: () => '/leases/lease-1/deposit',
  useRouter: () => ({ refresh }),
}));

import LeaseDepositPage from '@/app/(manager)/leases/[id]/deposit/page';
import TenantDepositPage from '@/app/(tenant)/deposit/page';
import { Deposit } from '@/components/deposit/Deposit';
import { TenantDeposit } from '@/components/deposit/TenantDeposit';
import { PageHeaderContext } from '@/components/shell/PageHeader';
import { ToastProvider } from '@/components/ui';
import type { Statement } from '@/lib/deposits/core';
import type { DepositView, TenantDeposit as TenantView } from '@/lib/deposits/load';
import { pressButton } from '../press';

const statement = (over: Partial<Statement> = {}): Statement => ({
  version: 1,
  home: 'Maple Court 4B',
  address: 'Maple Court, 1 Maple St, Unit 4B, Austin, TX 78701',
  tenants: ['Alex Rivera', 'Sam Reed'],
  landlord: 'Harbor Homes',
  replyTo: null,
  sendTo: null,
  from: '2026-01-01',
  until: '2026-12-31',
  held: [{ name: 'Security deposit', cents: 185_000 }],
  unpaid: [{ name: 'December rent', cents: 100_000, due: '2026-12-01' }],
  inHand: 185_000,
  owing: 100_000,
  back: 66_500,
  short: 0,
  kept: 118_500,
  deductions: [
    { id: 'd1', what: 'Broken window', cents: 18_000, room: 'Living room' },
    { id: 'd2', what: 'New key', cents: 500, room: null },
  ],
  paid: null,
  ...over,
});
const usual = { on: '2027-01-30', within: '30 days' };
const view = (over: Partial<DepositView> = {}): DepositView => ({
  leaseId: 'lease-1',
  statement: statement(),
  about: {
    d1: { files: [{ id: 'f1', name: 'Glazier.pdf' }], roomId: 'r1' },
    d2: { files: [], roomId: null },
  },
  rooms: [
    { id: 'r1', name: 'Living room' },
    { id: 'r2', name: 'Kitchen' },
  ],
  seen: 'seen-1',
  over: true,
  due: { on: '2027-01-30', past: false, usual },
  typed: false,
  interestCents: 0,
  told: null,
  byEmail: [
    { name: 'Alex Rivera', problem: null },
    { name: 'Sam Reed', problem: null },
  ],
  canEmail: false,
  letter: null,
  problem: null,
  sent: null,
  ...over,
});
const sent = { by: 'Jordan Mills', on: '2027-01-04T15:00:00.000Z', day: null, letter: 'letter-1' };
const byCheck = { with: 'CHECK' as const, checkNumber: '1042', on: '2027-01-04' };

/** Shows a statement; what the server says from then on is `next`. */
const show = (over: Partial<DepositView> = {}) => {
  const page = (given: DepositView) => (
    <ToastProvider>
      <Deposit view={given} />
    </ToastProvider>
  );
  const { rerender } = render(page(view(over)));
  const next = (then: Partial<DepositView>) => {
    const now = view({ ...over, ...then });
    actions.loadDepositAction.mockResolvedValue(now);
    // The page itself brings it, too.
    refresh.mockImplementation(() => rerender(page(now)));
  };
  next({});
  return next;
};
const words = (element: Element) => element.textContent!.replace(/\s+/g, ' ').trim();
const part = (name: string) => screen.getByRole('region', { name });
const rows = (name: string) =>
  [...part(name).querySelectorAll('dl > div')].map((row) => words(row));
const facts = () => rows('Statement');
const total = () => document.querySelector<HTMLElement>('p[data-mark]')!;
const dialog = (name: string) => screen.findByRole('dialog', { name });
const sending = () => dialog('Send the statement?');
const lines = (inside: Element) => [...inside.querySelectorAll('dl > div')].map(words);
const send = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Send' });

beforeEach(() => {
  vi.resetAllMocks();
  server.mode = 'live';
  vi.useFakeTimers({ now: new Date('2027-01-04T18:00:00Z'), toFake: ['Date'] });
  window.matchMedia = vi.fn(() => ({ matches: true })) as unknown as typeof window.matchMedia;
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
    this.dispatchEvent(new Event('close'));
  };
  for (const action of Object.values(actions)) action.mockResolvedValue({ saved: true });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('a statement that is put together', () => {
  it('leads from what is held to what goes back', () => {
    show();
    expect(rows('Held')).toEqual(['Security deposit$1,850.00']);
    expect(rows('Unpaid')).toEqual(['December rentDue Dec 1, 2026−$1,000.00']);
    expect(rows('Deductions')).toEqual([
      'Broken windowLiving room · Glazier.pdf−$180.00',
      'New key−$5.00',
    ]);
    expect([words(total()), total().dataset.mark]).toEqual(['To return$665.00', 'soon']);
    expect(facts()).toEqual(['Return byJan 30, 202730 days · Edit']);
    const at = (name: string) => screen.getByRole('link', { name }).getAttribute('href');
    expect(at('Glazier.pdf')).toBe('/api/files/f1/preview');
    expect(at('Ledger')).toBe('/leases/lease-1/ledger');
    expect(at('Move-out photos')).toBe('/leases/lease-1/condition?at=move-out');
    expect(at('Preview')).toBe('/api/deposits/lease-1');
    // The letter goes to the home they left until somebody knows better.
    const where = screen.getByRole('heading', { name: 'Send to' }).closest('div')!.parentElement!;
    expect(words(where)).toBe(
      'Send toAddMaple Court, 1 Maple St, Unit 4B, Austin, TX 78701No new address yet',
    );
    expect(send().disabled).toBe(false);
  });

  it('marks the last day once it has passed', () => {
    const day = () => screen.getByText('Jan 30, 2027').className;
    show();
    expect(day()).toBe('');
    cleanup();
    show({ due: { on: '2027-01-30', past: true, usual } });
    expect(day()).toMatch(/wrong/);
  });

  it('can have another day to go back by', async () => {
    const next = show();
    await pressButton('Edit: Return by');
    const field = () => screen.getByLabelText<HTMLInputElement>('Return by');
    expect([field().type, field().value]).toEqual(['date', '2027-01-30']);
    expect(document.activeElement).toBe(field());
    // What their lease or the law says stays in view.
    expect(screen.getByText('30 days: Jan 30, 2027')).toBeTruthy();
    fireEvent.change(field(), { target: { value: '2027-02-15' } });
    next({ due: { on: '2027-02-15', past: false, usual } });
    await pressButton('Save');
    expect(actions.saveDueAction).toHaveBeenCalledWith('lease-1', '2027-02-15');
    await waitFor(() =>
      expect(facts()).toEqual(['Return byFeb 15, 2027Instead of Jan 30, 2027 · Edit']),
    );
    await pressButton('Edit: Return by');
    fireEvent.keyDown(field(), { key: 'Escape' });
    expect(facts()).toHaveLength(1);
    // Without a day it is the usual one again.
    await pressButton('Edit: Return by');
    fireEvent.change(field(), { target: { value: '' } });
    await pressButton('Save');
    expect(actions.saveDueAction).toHaveBeenLastCalledWith('lease-1', '');
  });

  it('gets a day to go back by where neither the lease nor the law has one', async () => {
    const next = show({ due: { on: null, past: false, usual: null } });
    expect(facts()).toEqual(['Return byAdd']);
    await pressButton('Add: Return by');
    const field = screen.getByLabelText<HTMLInputElement>('Return by');
    expect(field.value).toBe('');
    expect(words(field.closest('form')!)).toBe('Return byCancelSave');
    fireEvent.change(field, { target: { value: '2027-02-15' } });
    actions.saveDueAction.mockResolvedValueOnce({ message: 'This is before they moved out.' });
    await pressButton('Save');
    expect(await screen.findByText('This is before they moved out.')).toBeTruthy();
    next({ due: { on: '2027-02-15', past: false, usual: null } });
    await pressButton('Save');
    await waitFor(() => expect(facts()).toEqual(['Return byFeb 15, 2027Edit']));
  });

  it('says why it can’t be sent yet', () => {
    show({
      ...{ over: false, due: null, rooms: [], problem: 'They haven’t moved out yet.' },
      statement: statement({ unpaid: [], deductions: [], back: 185_000, kept: 0 }),
    });
    expect(send().disabled).toBe(true);
    expect(screen.getByText('They haven’t moved out yet.')).toBeTruthy();
    expect(facts()).toEqual([]);
    expect(screen.queryByRole('region', { name: 'Unpaid' })).toBeNull();
    expect(words(part('Deductions'))).toBe('DeductionsAddNone');
    expect(screen.queryByRole('link', { name: 'Move-out photos' })).toBeNull();
  });

  it('is in red when the deposit doesn’t cover it, and plain when it does exactly', () => {
    show({ statement: statement({ back: 0, short: 15_000 }) });
    expect([words(total()), total().dataset.mark]).toEqual(['Still owed$150.00', 'late']);
    cleanup();
    show({ statement: statement({ back: 0 }) });
    expect([words(total()), total().dataset.mark]).toEqual(['To return$0.00', 'plain']);
  });

  it('has interest, once somebody adds it', async () => {
    const next = show();
    await pressButton('Add interest');
    const field = screen.getByRole('textbox', { name: 'Interest' });
    expect(document.activeElement).toBe(field);
    await userEvent.type(field, '12.34');
    next({
      interestCents: 1234,
      statement: statement({
        held: [
          { name: 'Security deposit', cents: 185_000 },
          { name: 'Interest', cents: 1234 },
        ],
        back: 67_734,
      }),
    });
    await pressButton('Save');
    expect(actions.saveAmountAction).toHaveBeenCalledWith('lease-1', 'interest', '12.34');
    await waitFor(() => expect(words(total())).toBe('To return$677.34'));
    expect(screen.queryByRole('button', { name: 'Add interest' })).toBeNull();
    // To change it, one starts from what stands there.
    await pressButton('Edit the interest');
    const again = screen.getByRole<HTMLInputElement>('textbox', { name: 'Interest' });
    expect(again.value).toBe('12.34');
    fireEvent.keyDown(again, { key: 'Escape' });
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(rows('Held')[1]).toBe('InterestEdit$12.34');
  });

  it('takes what is held from the landlord where the ledger has nothing', async () => {
    show({ typed: true, statement: statement({ unpaid: [], deductions: [], back: 185_000 }) });
    await pressButton('Edit the deposit');
    const field = screen.getByRole<HTMLInputElement>('textbox', { name: 'Security deposit' });
    expect(field.value).toBe('1,850.00');
    await userEvent.clear(field);
    await userEvent.type(field, 'much');
    actions.saveAmountAction.mockResolvedValue({ message: 'Enter an amount, like 1,850.00.' });
    await pressButton('Save');
    expect(actions.saveAmountAction).toHaveBeenCalledWith('lease-1', 'held', 'much');
    expect(await screen.findByText('Enter an amount, like 1,850.00.')).toBeTruthy();
    // What was typed is still there to be put right.
    expect(screen.getByRole<HTMLInputElement>('textbox').value).toBe('much');
  });

  it('says when not all of the deposit came in', () => {
    show({
      statement: statement({
        held: [{ name: 'Security deposit', cents: 100_000, of: 185_000 }],
        back: 0,
        inHand: 100_000,
      }),
    });
    expect(rows('Held')).toEqual(['Security depositOf $1,850.00 Record payment$1,000.00']);
    expect(screen.getByRole('link', { name: 'Record payment' }).getAttribute('href')).toBe(
      '/leases/lease-1/ledger?record=1',
    );
  });

  it('takes both addresses', async () => {
    const next = show({ problem: 'Add your address first.' });
    await pressButton('Add: New address');
    const theirs = '14 Elm St\nDallas, TX 75201';
    fireEvent.change(screen.getByRole('textbox', { name: 'New address' }), {
      target: { value: theirs },
    });
    const told = { by: 'Jordan Mills', on: '2027-01-04T15:00:00.000Z' };
    next({ told, statement: statement({ sendTo: theirs }) });
    await pressButton('Save');
    expect(actions.saveForwardingAction).toHaveBeenCalledWith('lease-1', theirs);
    const where = await screen.findByRole('button', { name: 'Edit: New address' });
    expect(words(where.closest('div')!.parentElement!)).toBe(
      'Send toEdit14 Elm St Dallas, TX 75201Jordan Mills, Jan 4, 2027',
    );

    await pressButton('Add: Your address');
    fireEvent.change(screen.getByRole('textbox', { name: 'Your address' }), {
      target: { value: '9 Cedar Row' },
    });
    next({ told, statement: statement({ sendTo: theirs, replyTo: '9 Cedar Row' }), problem: null });
    await pressButton('Save');
    expect(actions.saveOwnAddressAction).toHaveBeenCalledWith('lease-1', '9 Cedar Row');
    await waitFor(() => expect(send().disabled).toBe(false));
    expect(screen.queryByText('Add your address first.')).toBeNull();
  });

  it('takes a note of the landlord’s own', async () => {
    const next = show();
    await pressButton('Add: Note');
    const field = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Note' });
    expect([field.rows, field.maxLength]).toEqual([4, 1000]);
    const note = 'Check 1042 is for Alex.\nCheck 1043 is for Sam.';
    fireEvent.change(field, { target: { value: note } });
    next({ statement: statement({ note }) });
    await pressButton('Save');
    expect(actions.saveNoteAction).toHaveBeenCalledWith('lease-1', note);
    const edit = await screen.findByRole('button', { name: 'Edit: Note' });
    const box = edit.closest('div')!.parentElement!;
    expect(words(box)).toBe('NoteEditCheck 1042 is for Alex. Check 1043 is for Sam.');
    // It is no address.
    expect(box.querySelector('address')).toBeNull();
    await pressButton('Edit: Note');
    expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Note' }).value).toBe(note);
  });
});

describe('a deduction', () => {
  const oven = { id: 'd9', what: 'Oven door', cents: 12_000, room: 'Kitchen' };
  const box = () => dialog('Add deduction');
  const fill = async (inside: HTMLElement) => {
    const { getByLabelText } = within(inside);
    await userEvent.type(getByLabelText('What for'), 'Oven door');
    await userEvent.type(getByLabelText('Amount'), '120');
    await userEvent.selectOptions(getByLabelText(/^Room/), 'Kitchen');
    const receipt = new File(['bill'], 'Oven.pdf', { type: 'application/pdf' });
    await userEvent.upload(getByLabelText('Add receipt'), receipt);
  };
  const save = async (inside: HTMLElement) => {
    const button = inside.querySelector<HTMLButtonElement>('button[type=submit]')!;
    await waitFor(() => expect(button.disabled).toBe(false));
    await userEvent.click(button);
  };

  it('is written down with its room and its receipt', async () => {
    const next = show();
    const upload = vi.fn(async () => Response.json({ file: { id: 'f9', name: 'Oven.pdf' } }));
    vi.stubGlobal('fetch', upload);
    await pressButton('Add a deduction');
    const inside = await box();
    await fill(inside);
    actions.saveDeductionAction.mockResolvedValue({ saved: true, id: 'd9' });
    next({ statement: statement({ deductions: [oven], back: 73_000 }) });
    await save(inside);
    await waitFor(() => expect(rows('Deductions')).toEqual(['Oven doorKitchen−$120.00']));
    const [leaseId, id, form] = actions.saveDeductionAction.mock.calls[0];
    expect([leaseId, id, form.get('what'), form.get('amount'), form.get('room')]).toEqual([
      ...['lease-1', null, 'Oven door', '120', 'r2'],
    ]);
    const [address, { body }] = upload.mock.calls[0] as unknown as [string, { body: FormData }];
    expect([address, body.get('targetType'), body.get('targetId')]).toEqual([
      ...['/api/files', 'deduction', 'd9'],
    ]);
    expect(screen.queryByRole('dialog', { name: 'Add deduction' })).toBeNull();
  });

  it('is shown at once when its receipt failed, and only that is tried again', async () => {
    const next = show();
    const upload = vi.fn(async () => new Response(null, { status: 500 }));
    vi.stubGlobal('fetch', upload);
    await pressButton('Add a deduction');
    const inside = await box();
    await fill(inside);
    actions.saveDeductionAction.mockResolvedValue({ saved: true, id: 'd9' });
    next({ statement: statement({ deductions: [oven] }) });
    await save(inside);
    const partly = 'The deduction is saved, but not its receipts. Try again.';
    expect(await within(inside).findByText(partly)).toBeTruthy();
    expect(rows('Deductions')).toEqual(['Oven doorKitchen−$120.00']);
    upload.mockResolvedValue(Response.json({ file: { id: 'f9', name: 'Oven.pdf' } }));
    await save(inside);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add deduction' })).toBeNull());
    expect(actions.saveDeductionAction.mock.calls.map(([, id]) => id)).toEqual([null, 'd9']);
  });

  it('can be opened, put right and removed', async () => {
    const next = show();
    await pressButton('Broken window');
    const inside = await dialog('Edit deduction');
    const value = (label: string | RegExp) =>
      within(inside).getByLabelText<HTMLInputElement>(label).value;
    expect([value('What for'), value('Amount'), value(/^Room/)]).toEqual([
      ...['Broken window', '180.00', 'r1'],
    ]);
    expect(within(inside).getByRole('link', { name: 'Glazier.pdf' })).toBeTruthy();
    actions.saveDeductionAction.mockResolvedValue({
      problems: { what: 'Say what it is for.', amount: 'Enter an amount, like 180.00.' },
    });
    await save(inside);
    expect(await within(inside).findByText('Say what it is for.')).toBeTruthy();
    expect(actions.saveDeductionAction.mock.calls[0].slice(0, 2)).toEqual(['lease-1', 'd1']);

    await pressButton('Remove', inside);
    const asked = await dialog('Remove this deduction?');
    expect(asked.textContent).toContain('Broken window · $180.00');
    next({ statement: statement({ deductions: [], back: 85_000 }) });
    actions.removeDeductionAction.mockResolvedValue(undefined);
    await pressButton('Remove', asked);
    expect(await screen.findByText('Deduction removed')).toBeTruthy();
    expect(actions.removeDeductionAction).toHaveBeenCalledWith('d1');
    await waitFor(() => expect(words(total())).toBe('To return$850.00'));
  });
});

describe('sending it', () => {
  it('asks how the money goes back and says who gets it how', async () => {
    const next = show({ letter: { how: 'By mail', to: ['Sam Reed'] } });
    await pressButton('Send');
    const inside = await sending();
    expect(lines(inside)).toEqual(['To return$665.00', 'By mailSam Reed']);
    const tick = within(inside).getByRole<HTMLInputElement>('checkbox');
    expect([tick.checked, words(tick.closest('label')!)]).toEqual([
      ...[true, 'Email Alex Rivera and Sam Reed'],
    ]);
    // It goes out now, so there is no day to ask for.
    expect(within(inside).queryByLabelText('Sent on')).toBeNull();
    const today = within(inside).getByLabelText<HTMLInputElement>('Paid on');
    expect([today.value, today.max]).toEqual(['2027-01-04', '2027-01-04']);
    expect(within(inside).queryByLabelText('Check number')).toBeNull();
    // Without a choice nothing is sent, and it says what is missing.
    actions.sendStatementAction.mockResolvedValueOnce({
      problems: { paidWith: 'Choose how it was paid.' },
    });
    await pressButton('Send', inside);
    expect(await within(inside).findByText('Choose how it was paid.')).toBeTruthy();
    expect(actions.loadDepositAction).not.toHaveBeenCalled();

    await userEvent.click(within(inside).getByRole('radio', { name: 'Check' }));
    await userEvent.type(within(inside).getByLabelText('Check number'), '1042');
    next({ sent, statement: statement({ paid: byCheck }) });
    await pressButton('Send', inside);
    expect(await screen.findByText('Statement sent')).toBeTruthy();
    const [leaseId, seen, form] = actions.sendStatementAction.mock.lastCall!;
    expect([leaseId, seen, Object.fromEntries(form)]).toEqual([
      'lease-1',
      'seen-1',
      { email: 'on', paidWith: 'CHECK', date: '2027-01-04', checkNumber: '1042' },
    ]);
    await waitFor(() => expect(words(total())).toBe('Returned$665.00'));
  });

  it('only writes it down when nobody is to get an email', async () => {
    const next = show();
    await pressButton('Send');
    const inside = await sending();
    const field = (label: string) => within(inside).getByLabelText<HTMLInputElement>(label);
    await userEvent.click(within(inside).getByRole('checkbox'));
    // They have to get the letter then.
    expect(lines(inside)).toEqual(['To return$665.00', 'By mailAlex Rivera, Sam Reed']);
    expect([field('Sent on').value, field('Sent on').max]).toEqual(['2027-01-04', '2027-01-04']);
    // Unless they have had it for a while. It was paid then, too, until somebody says otherwise.
    fireEvent.change(field('Sent on'), { target: { value: '2026-12-20' } });
    expect(lines(inside)).toEqual(['To return$665.00']);
    expect(field('Paid on').value).toBe('2026-12-20');
    await userEvent.click(within(inside).getByRole('checkbox'));
    expect(within(inside).queryByLabelText('Sent on')).toBeNull();
    expect(field('Paid on').value).toBe('2027-01-04');
    await userEvent.click(within(inside).getByRole('checkbox'));
    fireEvent.change(field('Paid on'), { target: { value: '2026-12-22' } });
    fireEvent.change(field('Sent on'), { target: { value: '2025-12-21' } });
    expect(field('Paid on').value).toBe('2026-12-22');
    await userEvent.click(within(inside).getByRole('radio', { name: 'Cash' }));
    actions.sendStatementAction.mockResolvedValueOnce({
      problems: { sentOn: 'This is before they moved in.' },
    });
    await pressButton('Mark as sent', inside);
    const problem = await within(inside).findByText('This is before they moved in.');
    expect(problem.closest('.field')!.contains(field('Sent on'))).toBe(true);
    expect(actions.loadDepositAction).not.toHaveBeenCalled();
    fireEvent.change(field('Sent on'), { target: { value: '2026-12-21' } });
    next({ sent: { ...sent, day: '2026-12-21' }, statement: statement({ paid: byCheck }) });
    const saved = Promise.withResolvers<{ saved: true }>();
    actions.sendStatementAction.mockReturnValueOnce(saved.promise);
    await pressButton('Mark as sent', inside);
    const busy = await within(inside).findByRole<HTMLButtonElement>('button', { name: 'Saving…' });
    expect(busy.disabled).toBe(true);
    saved.resolve({ saved: true });
    expect(await screen.findByText('Statement marked as sent')).toBeTruthy();
    expect(Object.fromEntries(actions.sendStatementAction.mock.lastCall![2])).toEqual({
      ...{ sentOn: '2026-12-21', paidWith: 'CASH', date: '2026-12-22' },
    });
    await waitFor(() =>
      expect(facts()[0]).toBe('SentDec 21, 2026Recorded Jan 4, 2027Jordan Mills'),
    );
  });

  it('asks for the day at once where nobody can be emailed', async () => {
    show({ byEmail: [], letter: { how: 'Certified mail', to: ['Alex Rivera', 'Sam Reed'] } });
    await pressButton('Send');
    const inside = await sending();
    expect(within(inside).queryByRole('checkbox')).toBeNull();
    expect(lines(inside)[1]).toBe('Certified mailAlex Rivera, Sam Reed');
    expect(within(inside).getByLabelText<HTMLInputElement>('Sent on').value).toBe('2027-01-04');
    await userEvent.click(within(inside).getByRole('radio', { name: 'Cash' }));
    await pressButton('Mark as sent', inside);
    await waitFor(() => expect(actions.sendStatementAction).toHaveBeenCalled());
    // The day it is written down on needs no words.
    expect(Object.fromEntries(actions.sendStatementAction.mock.lastCall![2])).toEqual({
      ...{ paidWith: 'CASH', date: '2027-01-04' },
    });
  });

  it('asks for no payment when nothing goes back', async () => {
    show({ statement: statement({ back: 0, short: 15_000 }) });
    await pressButton('Send');
    const inside = await sending();
    expect(words(inside.querySelector('dl > div')!)).toBe('Still owed$150.00');
    expect(within(inside).queryByRole('radiogroup')).toBeNull();
    await pressButton('Send', inside);
    await waitFor(() => expect(actions.sendStatementAction).toHaveBeenCalled());
    expect([...actions.sendStatementAction.mock.lastCall![2].keys()]).toEqual(['email']);
  });

  it('shows what changed in the meantime before it can be tried again', async () => {
    const next = show();
    await pressButton('Send');
    const inside = await sending();
    await userEvent.click(within(inside).getByRole('radio', { name: 'Cash' }));
    actions.sendStatementAction.mockResolvedValueOnce({
      problems: {},
      message: 'Something changed. Look at it again.',
    });
    next({ seen: 'seen-2', statement: statement({ back: 60_000 }) });
    await pressButton('Send', inside);
    expect(await within(inside).findByText('Something changed. Look at it again.')).toBeTruthy();
    await waitFor(() => expect(words(inside.querySelector('dl > div')!)).toBe('To return$600.00'));
    await pressButton('Send', inside);
    await waitFor(() => expect(actions.sendStatementAction).toHaveBeenCalledTimes(2));
    expect(actions.sendStatementAction.mock.lastCall![1]).toBe('seen-2');
  });
});

describe('a statement that was sent', () => {
  it('stays as it was, with who got it how', () => {
    show({
      sent,
      statement: statement({ paid: byCheck, sendTo: '14 Elm St', replyTo: '9 Cedar Row' }),
      told: { by: 'Alex Rivera', on: '2027-01-02T15:00:00.000Z' },
      byEmail: [
        { name: 'Alex Rivera', problem: null },
        { name: 'Sam Reed', problem: 'The email to Sam Reed failed.' },
      ],
      letter: { how: 'By mail', to: ['Sam Reed'] },
    });
    expect([words(total()), total().dataset.mark]).toEqual(['Returned$665.00', 'paid']);
    expect(facts()).toEqual([
      'SentJan 4, 2027Jordan Mills',
      'ReturnedCheck 1042Jan 4, 2027',
      'By emailAlex Rivera, Sam ReedThe email to Sam Reed failed.',
      'By mailSam Reed',
    ]);
    // Nothing on it can be changed any more.
    expect(screen.getAllByRole('button').map(words)).toEqual(['Reopen']);
    expect(screen.queryByRole('link', { name: 'Ledger' })).toBeNull();
    const letter = screen.getByRole('link', { name: 'Print letter' });
    expect(letter.getAttribute('href')).toBe('/api/files/letter-1/preview');
    expect(screen.getByRole('heading', { name: 'Sent to' })).toBeTruthy();
  });

  it('keeps the note that went with it', () => {
    show({ sent, statement: statement({ note: 'Thank you.' }) });
    expect(words(screen.getByRole('heading', { name: 'Note' }).closest('div')!)).toBe('Note');
    expect(screen.getByText('Thank you.')).toBeTruthy();
    cleanup();
    show({ sent });
    expect(screen.queryByRole('heading', { name: 'Note' })).toBeNull();
  });

  it('can be emailed again, or for the first time', async () => {
    const failed = { name: 'Alex Rivera', problem: 'The email to Alex Rivera failed.' };
    const next = show({ sent, canEmail: true, byEmail: [failed] });
    actions.emailStatementAction.mockResolvedValue({
      ...{ sent: ['Alex Rivera'], test: false, problems: ['The email to Sam Reed failed.'] },
    });
    next({ byEmail: [{ name: 'Alex Rivera', problem: null }] });
    await pressButton('Email again');
    expect(actions.emailStatementAction).toHaveBeenCalledWith('lease-1');
    expect(await screen.findByText('Email sent')).toBeTruthy();
    expect((await screen.findByRole('alert')).textContent).toContain(
      'The email to Sam Reed failed.',
    );
    await waitFor(() => expect(facts().at(-1)).toBe('By emailAlex Rivera'));
    cleanup();

    show({ sent, canEmail: true, byEmail: [] });
    actions.emailStatementAction.mockResolvedValue({
      ...{ sent: ['Alex Rivera'], test: true, problems: [] },
    });
    await pressButton('Email');
    expect(await screen.findByText('Email recorded, not sent')).toBeTruthy();
    cleanup();

    show({ sent, canEmail: true, byEmail: [failed] });
    const mails = Promise.withResolvers<{ sent: string[]; test: boolean; problems: string[] }>();
    actions.emailStatementAction.mockReturnValueOnce(mails.promise);
    await pressButton('Email again');
    const button = screen.getByRole<HTMLButtonElement>('button', { name: 'Email again' });
    await waitFor(() => expect(button.disabled).toBe(true));
    mails.resolve({ sent: [], test: false, problems: ['Just sent. Try again in a minute.'] });
    expect(await screen.findByText('Just sent. Try again in a minute.')).toBeTruthy();
    expect(screen.queryByText('Email sent')).toBeNull();
    await waitFor(() => expect(button.disabled).toBe(false));
    cleanup();

    show({ sent, canEmail: true });
    actions.emailStatementAction.mockResolvedValue({ message: 'Email isn’t set up.' });
    await pressButton('Email again');
    expect(await screen.findByText('Email isn’t set up.')).toBeTruthy();
    expect(screen.queryByText('Email sent')).toBeNull();
  });

  it('has its letter at hand when nobody needs it on paper', () => {
    show({ sent, statement: statement({ unpaid: [], deductions: [], back: 185_000 }) });
    expect(screen.getByRole('link', { name: 'Letter' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Deductions' })).toBeNull();
    expect(screen.queryByText('No new address yet')).toBeNull();
  });

  it('can be reopened', async () => {
    const next = show({ sent });
    await pressButton('Reopen');
    const asked = await dialog('Reopen this statement?');
    next({ sent: null });
    await pressButton('Reopen', asked);
    expect(await screen.findByText('Statement reopened')).toBeTruthy();
    expect(actions.reopenStatementAction).toHaveBeenCalledWith('lease-1');
    await waitFor(() => expect(send()).toBeTruthy());
  });
});

describe('what the tenants see', () => {
  const tenants = (over: Partial<TenantView> = {}) => {
    const given: TenantView = {
      ...{ leaseId: 'lease-1', home: 'Maple Court 4B', sent: null, address: null },
      ...over,
    };
    return render(
      <ToastProvider>
        <TenantDeposit view={given} />
      </ToastProvider>,
    );
  };

  it('is the question where it should go', async () => {
    tenants();
    expect(screen.getByRole('heading', { name: 'Your new address' })).toBeTruthy();
    const field = screen.getByRole('textbox', { name: 'Address' });
    // It is just there: it must not open a phone's keyboard.
    expect(document.activeElement).toBe(document.body);
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
    fireEvent.change(field, { target: { value: '14 Elm St' } });
    await pressButton('Save');
    expect(actions.saveForwardingAction).toHaveBeenCalledWith('lease-1', '14 Elm St');
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it('is what they said, until it is sent', async () => {
    tenants({ address: '14 Elm St' });
    expect(screen.getByText('14 Elm St')).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
    await pressButton('Edit: Address');
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Address' }).value).toBe(
      '14 Elm St',
    );
    await pressButton('Cancel');
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('is the statement with its receipts and the letter', () => {
    tenants({
      address: '14 Elm St',
      sent: {
        on: sent.on,
        day: null,
        statement: statement({ paid: byCheck }),
        files: { d1: [{ id: 'f1', name: 'Glazier.pdf' }], d2: [] },
        letter: 'letter-1',
      },
    });
    expect(rows('Deductions')[0]).toBe('Broken windowLiving room · Glazier.pdf−$180.00');
    expect(words(total())).toBe('Returned$665.00');
    expect(facts()).toEqual(['SentJan 4, 2027', 'ReturnedCheck 1042Jan 4, 2027']);
    expect(screen.queryAllByRole('button')).toEqual([]);
    expect(screen.queryByRole('heading', { name: 'Note' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Letter' }).getAttribute('href')).toBe(
      '/api/files/letter-1/preview',
    );
  });

  it('says when it was written down, and what the landlord added', () => {
    const { on, letter } = sent;
    tenants({
      sent: {
        on,
        letter,
        day: '2026-12-20',
        statement: statement({ note: 'Thank you.' }),
        files: {},
      },
    });
    expect(facts()).toEqual(['SentDec 20, 2026Recorded Jan 4, 2027']);
    const note = screen.getByRole('heading', { name: 'Note' }).parentElement!;
    expect(words(note)).toBe('NoteThank you.');
  });
});

describe('the pages', () => {
  const session = (role: string) => ({
    ...{ subjectId: 'user-1', organizationId: 'org-1', email: 'x@example.test', name: 'Somebody' },
    ...{ role, tenantId: role === 'TENANT' ? 'tenant-1' : undefined },
  });
  beforeEach(() => void server.session.mockImplementation(session));

  it('show a landlord the statement of this lease', async () => {
    server.load.mockResolvedValue(view());
    const page = await LeaseDepositPage({ params: Promise.resolve({ id: 'lease-1' }) });
    const heads = vi.fn();
    render(
      <PageHeaderContext.Provider value={heads}>
        <ToastProvider>{page}</ToastProvider>
      </PageHeaderContext.Provider>,
    );
    expect(heads).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Maple Court 4B · Deposit',
        meta: 'Alex Rivera, Sam Reed',
        back: { href: '/leases/lease-1', label: 'Lease' },
      }),
    );
    const person = { organizationId: 'org-1', side: 'LANDLORD', id: 'user-1', name: 'Somebody' };
    expect(server.load).toHaveBeenCalledWith(person, 'lease-1', { email: true });
    // Where no email can be sent, everybody needs the letter.
    server.mode = 'off';
    await LeaseDepositPage({ params: Promise.resolve({ id: 'lease-1' }) });
    expect(server.load.mock.lastCall![2]).toEqual({ email: false });
    server.load.mockResolvedValue(null);
    await expect(LeaseDepositPage({ params: Promise.resolve({ id: 'other' }) })).rejects.toThrow(
      'not found',
    );
  });

  it('show a tenant only their own', async () => {
    const page = (lease?: string) =>
      TenantDepositPage({ searchParams: Promise.resolve({ lease }) });
    server.tenant.mockResolvedValue({
      ...{ leaseId: 'lease-1', home: 'Maple Court 4B', sent: null, address: null },
    });
    render(<ToastProvider>{await page('lease-1')}</ToastProvider>);
    expect(screen.getByRole('textbox', { name: 'Address' })).toBeTruthy();
    const person = { organizationId: 'org-1', side: 'TENANT', id: 'tenant-1', name: 'Somebody' };
    expect(server.tenant).toHaveBeenCalledWith(person, 'lease-1');
    server.tenant.mockResolvedValue(null);
    await expect(page('other')).rejects.toThrow('not found');
    await expect(page()).rejects.toThrow('not found');
    expect(server.tenant).toHaveBeenCalledTimes(2);
  });
});
