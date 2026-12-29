import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DepositError } from '@/lib/deposits/core';

const mocks = vi.hoisted(() => ({
  ...{ area: vi.fn(), role: vi.fn(), channel: vi.fn(), load: vi.fn() },
  ...{ change: vi.fn(), where: vi.fn(), send: vi.fn(), reopen: vi.fn() },
  ...{ tell: vi.fn(), again: vi.fn() },
}));
vi.mock('@/lib/auth/access', () => ({ requireArea: mocks.area, requireRole: mocks.role }));
vi.mock('@/lib/mail/channel', async (original) => ({
  ...(await original<typeof import('@/lib/mail/channel')>()),
  sessionChannel: mocks.channel,
}));
vi.mock('@/lib/deposits/load', () => ({ loadDeposit: mocks.load }));
vi.mock('@/lib/deposits/send', () => ({
  sendStatement: mocks.send,
  reopenStatement: mocks.reopen,
}));
vi.mock('@/lib/deposits/news', () => ({ tellStatement: mocks.tell, emailStatement: mocks.again }));
vi.mock('@/lib/deposits/store', async (original) => ({
  ...(await original<typeof import('@/lib/deposits/store')>()),
  changeDraft: mocks.change,
  sayWhere: mocks.where,
}));

const actions = await import('@/components/deposit/actions');

const session = {
  ...{ organizationId: 'org', subjectId: 'me', role: 'HELPER', areas: ['MONEY'] },
  ...{ name: 'Robin Hale', email: 'robin@example.test', tenantId: null },
};
const person = expect.objectContaining({ organizationId: 'org', side: 'LANDLORD', id: 'me' });
const off = { mode: 'off', reason: 'Email isn’t set up.' };
const sandbox = { mode: 'sandbox', origin: 'https://app.test', transport: { name: 'mock' } };
const mails = { sent: ['Alex Rivera'], test: true, problems: [] };
const typed = (fields: Record<string, string>) => {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.set(name, value);
  return form;
};
const paid = { paidWith: 'CHECK', checkNumber: '1042', date: '2027-01-02' };

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ now: new Date('2027-01-04T18:00:00Z'), toFake: ['Date'] });
  mocks.area.mockResolvedValue(session);
  mocks.role.mockResolvedValue(session);
  mocks.channel.mockResolvedValue(sandbox);
  mocks.send.mockResolvedValue({ returnId: 'r1' });
});
afterEach(() => void vi.useRealTimers());

it('asks whether money is somebody’s work before anything else', async () => {
  mocks.area.mockRejectedValue(new Error('not theirs'));
  const runs = [
    () => actions.loadDepositAction('l1'),
    () => actions.saveDeductionAction('l1', null, typed({})),
    () => actions.removeDeductionAction('d1'),
    () => actions.saveAmountAction('l1', 'held', '1'),
    () => actions.saveOwnAddressAction('l1', ''),
    () => actions.saveNoteAction('l1', ''),
    () => actions.saveDueAction('l1', ''),
    () => actions.sendStatementAction('l1', 'seen', typed({})),
    () => actions.emailStatementAction('l1'),
    () => actions.reopenStatementAction('l1'),
  ];
  for (const run of runs) await expect(run()).rejects.toMatchObject({ message: 'not theirs' });
  expect(mocks.area.mock.calls).toEqual(runs.map(() => ['MONEY']));
  for (const [name, work] of Object.entries(mocks))
    if (name !== 'area') expect(work, name).not.toHaveBeenCalled();
});

it('shows whether a statement can be emailed', async () => {
  mocks.load.mockResolvedValue({ leaseId: 'l1' });
  expect(await actions.loadDepositAction('l1')).toEqual({ leaseId: 'l1' });
  expect(mocks.load).toHaveBeenLastCalledWith(person, 'l1', { email: true });
  mocks.channel.mockResolvedValue(off);
  await actions.loadDepositAction('l1');
  expect(mocks.load).toHaveBeenLastCalledWith(person, 'l1', { email: false });
});

it('writes down what the landlord says about it', async () => {
  const said = (what: object) => expect(mocks.change).toHaveBeenLastCalledWith(person, 'l1', what);
  expect(await actions.saveNoteAction('l1', ' Two  checks. \n\n Thank you! ')).toEqual({
    saved: true,
  });
  said({ note: 'Two checks.\nThank you!' });
  await actions.saveNoteAction('l1', '  ');
  said({ note: null });
  expect(await actions.saveDueAction('l1', '2027-01-20')).toEqual({ saved: true });
  said({ dueOn: new Date('2027-01-20') });
  await actions.saveDueAction('l1', '');
  said({ dueOn: null });
  await actions.saveOwnAddressAction('l1', '500 Congress Ave\nAustin, TX 78701');
  said({ replyTo: '500 Congress Ave\nAustin, TX 78701' });
  await actions.saveAmountAction('l1', 'held', '1,850.50');
  said({ heldCents: 185_050 });
  await actions.saveAmountAction('l1', 'interest', ' ');
  said({ interestCents: 0 });
});

it('says what is wrong instead of saving it', async () => {
  const refused = [
    [actions.saveNoteAction('l1', 'x'.repeat(1_001)), 'Use up to 1000 characters.'],
    [actions.saveDueAction('l1', '2027-02-30'), 'Enter a valid date.'],
    [actions.saveOwnAddressAction('l1', 'x'.repeat(301)), 'Use up to 300 characters.'],
    [actions.saveAmountAction('l1', 'held', 'much'), 'Enter an amount, like 1,850.00.'],
  ] as const;
  for (const [answer, message] of refused) expect(await answer).toEqual({ message });
  expect(mocks.change).not.toHaveBeenCalled();

  mocks.change.mockRejectedValueOnce(new DepositError('This is before they moved out.'));
  expect(await actions.saveDueAction('l1', '2026-01-20')).toEqual({
    message: 'This is before they moved out.',
  });
  mocks.change.mockRejectedValueOnce(new Error('database'));
  await expect(actions.saveNoteAction('l1', 'x')).rejects.toMatchObject({ message: 'database' });
});

it('emails a statement only when that is ticked', async () => {
  const money = { with: 'CHECK', checkNumber: '1042', on: '2027-01-02' };
  expect(await actions.sendStatementAction('l1', 'seen', typed({ ...paid, email: 'on' }))).toEqual({
    saved: true,
  });
  expect(mocks.send).toHaveBeenLastCalledWith(person, 'l1', {
    ...{ seen: 'seen', paid: money, sentOn: null },
  });
  expect(mocks.tell).toHaveBeenCalledExactlyOnceWith(session, 'r1', sandbox);

  mocks.tell.mockClear();
  await actions.sendStatementAction('l1', 'seen', typed({ ...paid, sentOn: '2027-01-02' }));
  expect(mocks.send).toHaveBeenLastCalledWith(person, 'l1', {
    ...{ seen: 'seen', paid: money, sentOn: '2027-01-02' },
  });
  // Without money to return, and out today.
  await actions.sendStatementAction('l1', 'seen', typed({}));
  expect(mocks.send).toHaveBeenLastCalledWith(person, 'l1', {
    ...{ seen: 'seen', paid: null, sentOn: null },
  });
  expect(mocks.tell).not.toHaveBeenCalled();

  mocks.channel.mockResolvedValue(off);
  expect(await actions.sendStatementAction('l1', 'seen', typed({ email: 'on' }))).toEqual({
    saved: true,
  });
  expect(mocks.tell).not.toHaveBeenCalled();
});

it('has sent a statement even if its emails fail', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  mocks.tell.mockRejectedValue(new Error('database'));
  expect(await actions.sendStatementAction('l1', 'seen', typed({ email: 'on' }))).toEqual({
    saved: true,
  });
  expect(log).toHaveBeenCalledOnce();
  log.mockRestore();
});

it('says at the field why a statement can’t be sent', async () => {
  const form = typed({ ...paid, date: '2027-02-01', sentOn: '' });
  expect(await actions.sendStatementAction('l1', 'seen', form)).toEqual({
    problems: { date: 'This date is in the future.', sentOn: 'Enter the date you sent it.' },
  });
  expect(mocks.send).not.toHaveBeenCalled();

  const refuse = async (error: Error) => {
    mocks.send.mockRejectedValueOnce(error);
    return actions.sendStatementAction('l1', 'seen', typed({ email: 'on' }));
  };
  for (const field of ['date', 'sentOn'] as const)
    expect(await refuse(new DepositError('This is before they moved in.', field))).toEqual({
      problems: { [field]: 'This is before they moved in.' },
    });
  expect(await refuse(new DepositError('It has changed.'))).toEqual({
    ...{ problems: {}, message: 'It has changed.' },
  });
  await expect(refuse(new Error('database'))).rejects.toMatchObject({ message: 'database' });
  expect(mocks.tell).not.toHaveBeenCalled();
});

it('emails one that was sent before', async () => {
  mocks.again.mockResolvedValueOnce(mails);
  expect(await actions.emailStatementAction('l1')).toEqual(mails);
  expect(mocks.again).toHaveBeenCalledExactlyOnceWith(session, 'l1', sandbox);
  mocks.again.mockRejectedValueOnce(new DepositError('Email isn’t set up.'));
  expect(await actions.emailStatementAction('l1')).toEqual({ message: 'Email isn’t set up.' });
  mocks.again.mockRejectedValueOnce(new Error('database'));
  await expect(actions.emailStatementAction('l1')).rejects.toMatchObject({ message: 'database' });
});

it('reopens one, or says why not', async () => {
  expect(await actions.reopenStatementAction('l1')).toEqual({ saved: true });
  expect(mocks.reopen).toHaveBeenCalledExactlyOnceWith(person, 'l1');
  const message = 'Reopen the statement of their next lease first.';
  mocks.reopen.mockRejectedValueOnce(new DepositError(message));
  expect(await actions.reopenStatementAction('l1')).toEqual({ message });
});

it('lets both sides say where the letter goes', async () => {
  const tenant = { ...session, role: 'TENANT', areas: [], tenantId: 't1' };
  mocks.role.mockResolvedValue(tenant);
  expect(await actions.saveForwardingAction('l1', '7 Harbor St\nMiami, FL')).toEqual({
    saved: true,
  });
  expect(mocks.role).toHaveBeenLastCalledWith('MANAGER', 'HELPER', 'TENANT');
  const them = expect.objectContaining({ side: 'TENANT', id: 't1' });
  expect(mocks.where).toHaveBeenLastCalledWith(them, 'l1', '7 Harbor St\nMiami, FL');
  mocks.role.mockResolvedValue({ ...session, areas: ['REPAIRS'] });
  expect(await actions.saveForwardingAction('l1', 'x')).toEqual({
    message: 'This is gone. Reload the page.',
  });
  expect(mocks.where).toHaveBeenCalledOnce();
});
