import { beforeEach, expect, it, vi } from 'vitest';
import { OfferError } from '@/lib/leasing/offers';

const mocks = vi.hoisted(() => ({
  ...{ area: vi.fn(), channel: vi.fn() },
  ...{ send: vi.fn(), remind: vi.fn(), answer: vi.fn(), withdraw: vi.fn() },
}));
vi.mock('@/lib/auth/access', () => ({ requireArea: mocks.area }));
vi.mock('@/lib/mail/channel', async (original) => ({
  ...(await original<typeof import('@/lib/mail/channel')>()),
  sessionChannel: mocks.channel,
}));
vi.mock('@/lib/leasing/offers', async (original) => ({
  ...(await original<typeof import('@/lib/leasing/offers')>()),
  sendOffer: mocks.send,
  remindOffer: mocks.remind,
  answerOffer: mocks.answer,
  withdrawOffer: mocks.withdraw,
}));

const { answerOfferAction, remindOfferAction, sendOfferAction, withdrawOfferAction } =
  await import('@/app/(manager)/leasing/actions');

const session = { organizationId: 'org', subjectId: 'me', role: 'HELPER', areas: ['LEASING'] };
const channel = { mode: 'off', reason: 'Email isn’t set up.' };
const mails = { sent: ['Kim Lee'], test: true, problems: [] };
const typed = (fields: Record<string, string>) => {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.set(name, value);
  return form;
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.area.mockResolvedValue(session);
  mocks.channel.mockResolvedValue(channel);
});

it('asks whether offers are somebody’s work before anything else', async () => {
  mocks.area.mockRejectedValue(new Error('not theirs'));
  for (const run of [
    () => sendOfferAction('l1', typed({})),
    () => remindOfferAction('o1'),
    () => answerOfferAction('o1', 'agreed', null),
    () => withdrawOfferAction('o1', null, typed({})),
  ])
    await expect(run()).rejects.toMatchObject({ message: 'not theirs' });
  expect(mocks.area.mock.calls).toEqual(Array(4).fill(['LEASING']));
  for (const [name, work] of Object.entries(mocks))
    if (name !== 'area') expect(work, name).not.toHaveBeenCalled();
});

it('sends an offer by email only when that is ticked', async () => {
  mocks.send.mockResolvedValue(mails);
  const terms = { rent: '1,465', until: '2028-02-29' };
  expect(await sendOfferAction('l1', typed({ ...terms, email: 'on' }))).toEqual({
    saved: true,
    mails,
  });
  expect(mocks.send).toHaveBeenLastCalledWith(session, 'l1', { ...terms, email: true }, channel);
  await sendOfferAction('l1', typed(terms));
  expect(mocks.send).toHaveBeenLastCalledWith(session, 'l1', { ...terms, email: false }, channel);
});

it('says at the field what is wrong with an offer', async () => {
  mocks.send.mockRejectedValue(new OfferError('Enter the new rent.', 'rent'));
  expect(await sendOfferAction('l1', typed({}))).toMatchObject({
    problems: { rent: 'Enter the new rent.' },
  });
});

it('writes an answer down against the one that was on the screen', async () => {
  for (const [answer, seen, stored, before] of [
    ['agreed', null, 'AGREED', null],
    ['declined', 'agreed', 'DECLINED', 'AGREED'],
    [null, 'declined', null, 'DECLINED'],
  ] as const) {
    expect(await answerOfferAction('o1', answer, seen)).toEqual({ saved: true });
    expect(mocks.answer).toHaveBeenLastCalledWith(session, 'o1', stored, { seen: before });
  }
  // What a page never sends counts as no answer.
  await answerOfferAction('o1', 'AGREED' as 'agreed', 'x' as 'agreed');
  expect(mocks.answer).toHaveBeenLastCalledWith(session, 'o1', null, { seen: null });
});

it('withdraws an offer against the answer that was on the screen', async () => {
  mocks.withdraw.mockResolvedValue(mails);
  expect(await withdrawOfferAction('o1', 'agreed', typed({ email: 'on' }))).toEqual({
    saved: true,
    mails,
  });
  const told = (seen: string | null, email: boolean) =>
    expect(mocks.withdraw).toHaveBeenLastCalledWith(session, 'o1', { seen, email }, channel);
  told('AGREED', true);
  await withdrawOfferAction('o1', null, typed({}));
  told(null, false);
});

it('hands on why something can’t be done, and nothing else', async () => {
  const refused = new OfferError('Their answer has changed in the meantime.');
  mocks.answer.mockRejectedValueOnce(refused);
  mocks.withdraw.mockRejectedValueOnce(refused);
  const message = 'Their answer has changed in the meantime.';
  expect(await answerOfferAction('o1', 'agreed', null)).toMatchObject({ message });
  expect(await withdrawOfferAction('o1', null, typed({}))).toMatchObject({ message });
  mocks.answer.mockRejectedValueOnce(new Error('database'));
  await expect(answerOfferAction('o1', 'agreed', null)).rejects.toMatchObject({
    message: 'database',
  });
  mocks.withdraw.mockRejectedValueOnce(new Error('database'));
  await expect(withdrawOfferAction('o1', null, typed({}))).rejects.toMatchObject({
    message: 'database',
  });
});
