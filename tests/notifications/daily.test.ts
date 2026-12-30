import type { PrismaClient } from '@prisma/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  rents: vi.fn(async () => {}),
  organizations: vi.fn(),
  settings: vi.fn(),
  channel: vi.fn(),
  request: vi.fn(),
  send: vi.fn(),
  accounts: vi.fn(async () => {}),
  methods: vi.fn(async () => {}),
  bank: vi.fn(async () => {}),
  fees: vi.fn(async () => {}),
  autopay: vi.fn(async () => {}),
  deposits: vi.fn(async () => {}),
  repairs: vi.fn(async () => {}),
  messages: vi.fn(async () => {}),
  rules: vi.fn(async () => {}),
  costs: vi.fn(async () => {}),
  income: vi.fn(async () => {}),
  after: vi.fn(),
  wait: vi.fn(async () => {}),
}));
vi.mock('@/lib/db/client', () => ({ db: {} }));
vi.mock('next/server', () => ({ after: mocks.after }));
vi.mock('node:timers/promises', () => ({ setTimeout: mocks.wait }));
vi.mock('@/lib/mail/channel', () => ({
  mailChannel: mocks.channel,
  sessionChannel: mocks.request,
}));
vi.mock('@/lib/leases/steps', () => ({ beginRentChanges: mocks.rents }));
vi.mock('@/lib/payments/accounts', () => ({ askAboutAccounts: mocks.accounts }));
vi.mock('@/lib/payments/methods', () => ({ askAboutMethods: mocks.methods }));
vi.mock('@/lib/ledger/unanswered', () => ({ askAboutPayments: mocks.bank }));
vi.mock('@/lib/autopay/round', () => ({ runAutopay: mocks.autopay }));
vi.mock('@/lib/ledger/automatic-fees', () => ({ addDueLateFees: mocks.fees }));
vi.mock('@/lib/deposits/news', () => ({ remindOfDeposits: mocks.deposits }));
vi.mock('@/lib/maintenance/news', () => ({ sendLeftRepairMails: mocks.repairs }));
vi.mock('@/lib/messages/news', () => ({ sendLeftMessageMails: mocks.messages }));
vi.mock('@/lib/rules/news', () => ({ sendLeftRuleMails: mocks.rules }));
vi.mock('@/lib/expenses/repeats', () => ({ enterDueCosts: mocks.costs }));
vi.mock('@/lib/income/repeats', () => ({ enterDueIncome: mocks.income }));
vi.mock('@/lib/notifications/run', () => ({ sendNotices: mocks.send, UNDO_MS: 60_000 }));
vi.mock('@/lib/notifications/settings', () => ({
  organizationsWithNotices: mocks.organizations,
  noticeSettings: mocks.settings,
}));
import { register } from '@/instrumentation';
import { sendDueNotices, startDailyNotices } from '@/lib/notifications/daily';
import { repairChanged } from '@/lib/notifications/repair-news';

const client = {} as PrismaClient;
const live = { mode: 'live' };
const at = (time: string) => new Date(`2026-12-29T${time}Z`);
const errors = vi.spyOn(console, 'error');

beforeEach(() => {
  vi.clearAllMocks();
  errors.mockImplementation(() => {});
  mocks.organizations.mockResolvedValue(['a', 'b', 'c']);
  mocks.channel.mockResolvedValue(live);
  mocks.request.mockResolvedValue(live);
  mocks.send.mockResolvedValue({ considered: 1, sent: 1 });
  mocks.settings.mockResolvedValue({ REPAIR_UPDATE: { since: new Date(0), by: 'jordan' } });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

it('sends by day in every state, to every organization that wants it', async () => {
  await sendDueNotices({ client, env: {}, now: at('14:59:59') });
  expect(mocks.organizations).not.toHaveBeenCalled();
  const now = at('15:00:00');
  await sendDueNotices({ client, env: { PORT: '3111' }, now });
  expect(mocks.send.mock.calls).toEqual(
    ['a', 'b', 'c'].map((organization) => [organization, live, { client, now }]),
  );
  expect(mocks.channel.mock.calls[0].slice(0, 2)).toEqual(['a', 'http://localhost:3111']);
});

it('goes on with the others when one organization has no email or something breaks', async () => {
  mocks.channel.mockResolvedValueOnce({ mode: 'off', reason: 'Email isn’t set up.' });
  mocks.send.mockRejectedValueOnce(new Error('broken lease'));
  await sendDueNotices({ client, env: {}, now: at('16:00:00') });
  expect(mocks.send.mock.calls.map(([organization]) => organization)).toEqual(['b', 'c']);
  expect(errors).toHaveBeenCalledOnce();
});

it('looks a minute after the start and then every hour, one round at a time', async () => {
  vi.useFakeTimers({ now: at('16:00:00') });
  let finish = () => {};
  mocks.organizations.mockImplementation(
    () => new Promise((resolve) => (finish = () => resolve([]))),
  );
  startDailyNotices();
  await vi.advanceTimersByTimeAsync(59_000);
  expect(mocks.organizations).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1_000);
  expect(mocks.organizations).toHaveBeenCalledTimes(1);
  // The first round is still busy when the hour is over.
  await vi.advanceTimersByTimeAsync(3_600_000);
  expect(mocks.organizations).toHaveBeenCalledTimes(1);
  finish();
  await vi.advanceTimersByTimeAsync(3_600_000);
  expect(mocks.organizations).toHaveBeenCalledTimes(2);
  finish();
});

it('begins with the rent of the day, pays, adds late fees, then writes to people; what repeats comes last', async () => {
  vi.useFakeTimers({ now: at('16:00:00') });
  const steps: string[] = [];
  const breaks = (step: string) => async () => {
    steps.push(step);
    throw new Error(`${step} are down`);
  };
  mocks.rents.mockImplementationOnce(breaks('rents'));
  mocks.accounts.mockImplementationOnce(breaks('accounts'));
  mocks.methods.mockImplementationOnce(breaks('methods'));
  mocks.bank.mockImplementationOnce(breaks('payments'));
  mocks.autopay.mockImplementationOnce(breaks('autopays'));
  mocks.fees.mockImplementationOnce(breaks('late fees'));
  mocks.organizations.mockImplementationOnce(breaks('emails'));
  mocks.deposits.mockImplementationOnce(breaks('deposits'));
  mocks.repairs.mockImplementationOnce(breaks('repairs'));
  mocks.messages.mockImplementationOnce(breaks('messages'));
  mocks.rules.mockImplementationOnce(breaks('house rules'));
  mocks.costs.mockImplementationOnce(breaks('costs'));
  mocks.income.mockImplementationOnce(breaks('other income'));
  startDailyNotices();
  await vi.advanceTimersByTimeAsync(60_000);
  // One that fails doesn't stop the others, and all are tried again an hour later.
  expect(steps).toEqual([
    'rents',
    'accounts',
    'methods',
    'payments',
    'autopays',
    'late fees',
    'emails',
    'deposits',
    'repairs',
    'messages',
    'house rules',
    'costs',
    'other income',
  ]);
  expect(errors).toHaveBeenCalledTimes(13);
  await vi.advanceTimersByTimeAsync(3_600_000);
  const { rents, accounts, methods, bank, autopay, fees, organizations, costs, income } = mocks;
  for (const step of [rents, accounts, methods, bank, autopay, fees, organizations, costs, income])
    expect(step).toHaveBeenCalledTimes(2);
  for (const step of [mocks.deposits, mocks.repairs, mocks.messages, mocks.rules])
    expect(step).toHaveBeenCalledTimes(2);
});

it('takes nobody’s rent and writes to nobody at night', async () => {
  vi.useFakeTimers({ now: at('14:30:00') });
  startDailyNotices();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(mocks.rents).toHaveBeenCalledTimes(1);
  expect(mocks.fees).toHaveBeenCalledTimes(1);
  const byDay = [mocks.autopay, mocks.deposits, mocks.repairs, mocks.messages, mocks.rules];
  for (const step of byDay) expect(step).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(3_600_000);
  for (const step of byDay) expect(step).toHaveBeenCalledTimes(1);
});

it('runs in a server, not while the app is built or at the edge', async () => {
  vi.useFakeTimers({ now: at('16:00:00') });
  const rounds = async () => {
    await register();
    await vi.advanceTimersByTimeAsync(60_000);
    return mocks.organizations.mock.calls.length;
  };
  vi.stubEnv('NEXT_RUNTIME', 'edge');
  expect(await rounds()).toBe(0);
  vi.stubEnv('NEXT_RUNTIME', 'nodejs');
  vi.stubEnv('NEXT_PHASE', 'phase-production-build');
  expect(await rounds()).toBe(0);
  vi.stubEnv('NEXT_PHASE', 'phase-production-server');
  expect(await rounds()).toBe(1);
});

it('tells a tenant about their repair after the manager has their answer', async () => {
  const change = async () => {
    repairChanged({ organizationId: 'org' }, 'leak');
    await mocks.after.mock.lastCall![0]();
  };
  repairChanged({ organizationId: 'org' }, 'leak');
  expect(mocks.settings).not.toHaveBeenCalled();

  await change();
  expect(mocks.wait).toHaveBeenCalledExactlyOnceWith(65_000);
  expect(mocks.send).toHaveBeenCalledExactlyOnceWith('org', live, { requestId: 'leak' });
  // A sandbox sends nothing that could need to be stopped.
  mocks.request.mockResolvedValue({ mode: 'sandbox' });
  await change();
  expect(mocks.wait).toHaveBeenCalledOnce();
  expect(mocks.send).toHaveBeenCalledTimes(2);

  mocks.request.mockResolvedValue({ mode: 'off', reason: 'Email isn’t set up.' });
  await change();
  mocks.request.mockResolvedValue(live);
  mocks.settings.mockResolvedValue({});
  await change();
  expect(mocks.send).toHaveBeenCalledTimes(2);
  // The change is saved whatever becomes of its email.
  mocks.settings.mockRejectedValue(new Error('database down'));
  await change();
  expect(errors).toHaveBeenCalledOnce();
});
