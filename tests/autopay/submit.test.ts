import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  set: vi.fn(),
  stop: vi.fn(),
  take: vi.fn(),
  mails: vi.fn(),
  channel: vi.fn(),
  later: [] as (() => Promise<unknown>)[],
}));
vi.mock('next/server', () => ({
  after: (work: () => Promise<unknown>) => void mocks.later.push(work),
}));
vi.mock('@/lib/auth/server-session', () => ({ getSession: mocks.session }));
vi.mock('@/lib/autopay/settings', async (original) => ({
  ...(await original<typeof import('@/lib/autopay/settings')>()),
  setAutopay: mocks.set,
  stopAutopay: mocks.stop,
}));
vi.mock('@/lib/autopay/take', () => ({ takeAutopay: mocks.take }));
vi.mock('@/lib/autopay/mail', () => ({ sendAutopayMails: mocks.mails }));
vi.mock('@/lib/mail/channel', () => ({ sessionChannel: mocks.channel }));
import { POST } from '@/app/(tenant)/pay/autopay/submit/route';
import { AutopayError, type AutopayProblem } from '@/lib/autopay/settings';

const channel = { mode: 'sandbox' };
const steps: string[] = [];
beforeEach(() => {
  vi.resetAllMocks();
  mocks.later.length = 0;
  steps.length = 0;
  mocks.session.mockResolvedValue({
    role: 'TENANT',
    tenantId: 'alex',
    organizationId: 'org',
    name: 'Alex Rivera',
  });
  mocks.set.mockImplementation(async () => {
    steps.push('saved');
    return { autopayId: 'autopay', leaseIds: ['lease', 'next'], change: 'on' };
  });
  mocks.stop.mockResolvedValue({ autopayId: 'autopay' });
  mocks.take.mockImplementation(async () => steps.push('taken'));
  mocks.mails.mockImplementation(async () => steps.push('told'));
  mocks.channel.mockResolvedValue(channel);
});
const tenant = { organizationId: 'org', tenantId: 'alex', name: 'Alex Rivera' };
const fields = { home: 'home/1', rent: '185000', 'pay-option': 'saved:card-1', early: '3' };
const post = (change: Record<string, string> = {}, headers: Record<string, string> = {}) =>
  POST(
    new Request('http://localhost:3000/pay/autopay/submit', {
      method: 'POST',
      headers: { Origin: 'http://localhost:3000', ...headers },
      body: new URLSearchParams({ ...fields, ...change }),
    }),
  );
const goesTo = async (response: Promise<Response>) => {
  const { status, headers } = await response;
  expect(status).toBe(303);
  expect(headers.get('Cache-Control')).toBe('no-store');
  return headers.get('Location');
};
const told = () => Promise.all(mocks.later.map((work) => work()));

describe('what a tenant sends to set autopay', () => {
  it('is saved, pays what is due today, and is written to them after their answer', async () => {
    expect(await goesTo(post())).toBe('/pay?notice=autopay-on');
    expect(mocks.set).toHaveBeenCalledExactlyOnceWith(tenant, {
      unitId: 'home/1',
      daysBefore: 3,
      shareCents: null,
      rentCents: 185_000,
      payWith: { methodId: 'card-1' },
    });
    // For their leases alone: the round does the rest of the landlord's.
    expect(mocks.take).toHaveBeenCalledExactlyOnceWith('org', { leaseIds: ['lease', 'next'] });
    expect(steps).toEqual(['saved', 'taken']);
    await told();
    expect(steps).toEqual(['saved', 'taken', 'told']);
    expect(mocks.mails).toHaveBeenCalledExactlyOnceWith('org', channel, { autopayId: 'autopay' });
  });

  it('can be a part of the rent, from an account that is new', async () => {
    const choice = {
      'pay-option': 'ach:tok:with:colons',
      share: 'part',
      amount: '$925.50',
      early: '0',
    };
    mocks.set.mockResolvedValue({ autopayId: 'autopay', leaseIds: ['lease'], change: 'changed' });
    expect(await goesTo(post(choice))).toBe('/pay?notice=autopay-saved');
    expect(mocks.set.mock.calls[0][1]).toMatchObject({
      daysBefore: 0,
      shareCents: 92_550,
      payWith: { type: 'ach', token: 'tok:with:colons' },
    });
    // The amount of somebody who has chosen all of it since is not a part.
    await post({ ...choice, share: 'all' });
    expect(mocks.set.mock.calls[1][1]).toMatchObject({ shareCents: null });
  });

  it('does nothing more where nothing has changed', async () => {
    mocks.set.mockResolvedValue({ autopayId: 'autopay', leaseIds: ['lease'], change: null });
    expect(await goesTo(post())).toBe('/pay?notice=autopay-saved');
    expect(mocks.take).not.toHaveBeenCalled();
    expect(mocks.later).toEqual([]);
  });

  it('turns it off, and nothing else', async () => {
    expect(await goesTo(post({ stop: 'yes' }))).toBe('/pay?notice=autopay-off');
    expect(mocks.stop).toHaveBeenCalledExactlyOnceWith(tenant, 'home/1');
    expect(mocks.set).not.toHaveBeenCalled();
    expect(mocks.take).not.toHaveBeenCalled();
    await told();
    expect(mocks.mails).toHaveBeenCalledTimes(1);
    // It was off already.
    mocks.stop.mockResolvedValue(null);
    mocks.later.length = 0;
    expect(await goesTo(post({ stop: 'yes' }))).toBe('/pay?notice=autopay-off');
    expect(mocks.later).toEqual([]);
  });

  it('is on, whatever comes of today’s payment and of the email', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.take.mockRejectedValue(new Error('The bank is closed'));
    mocks.mails.mockRejectedValue(new Error('The mail server is down'));
    expect(await goesTo(post())).toBe('/pay?notice=autopay-on');
    await told();
    expect(errors).toHaveBeenCalledTimes(2);
    // Without a mail server there is nobody to ask.
    mocks.channel.mockResolvedValue({ mode: 'off' });
    mocks.mails.mockClear();
    await post();
    await told();
    expect(mocks.mails).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it.each<AutopayProblem>(['rent-changed', 'amount', 'roommate', 'method', 'unavailable'])(
    'goes back to the form with what is wrong: %s',
    async (problem) => {
      mocks.set.mockRejectedValue(new AutopayError(problem));
      expect(await goesTo(post())).toBe(`/pay/autopay?home=home%2F1&notice=${problem}`);
      expect(mocks.take).not.toHaveBeenCalled();
      expect(mocks.later).toEqual([]);
    },
  );

  it('doesn’t guess: neither how to pay, nor when, nor what went wrong', async () => {
    for (const option of ['', 'cash:now'])
      expect(await goesTo(post({ 'pay-option': option }))).toContain('notice=method');
    expect(mocks.set).not.toHaveBeenCalled();
    for (const early of ['', '-1', '3 days', '10']) {
      await post({ early });
      expect(mocks.set.mock.lastCall![1].daysBefore, early).toBeNaN();
    }
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.set.mockRejectedValue(new Error('The database is away'));
    expect(await goesTo(post())).toBe('/pay/autopay?home=home%2F1&notice=failed');
    expect(errors).toHaveBeenCalledTimes(1);
    errors.mockRestore();
  });

  it('is only taken from a tenant, and from our own page', async () => {
    for (const session of [null, { role: 'MANAGER', organizationId: 'org' }, { role: 'TENANT' }]) {
      mocks.session.mockResolvedValueOnce(session);
      expect(await goesTo(post())).toBe('/sign-in');
    }
    expect((await post({}, { Origin: 'https://other.example' })).status).toBe(403);
    expect((await post({ stop: 'yes' }, { 'Sec-Fetch-Site': 'cross-site' })).status).toBe(403);
    expect(mocks.set).not.toHaveBeenCalled();
    expect(mocks.stop).not.toHaveBeenCalled();
  });
});
