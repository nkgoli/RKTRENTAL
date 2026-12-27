import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LeaseServiceError } from '@/lib/leases/error';

const session = { organizationId: 'org', subjectId: 'me', name: 'Morgan', role: 'MANAGER' };
const mocks = vi.hoisted(() => ({
  area: vi.fn(),
  lateFees: vi.fn(),
  online: vi.fn(),
  stop: vi.fn(),
  refresh: vi.fn(),
  afterwards: vi.fn(),
  mails: vi.fn(),
}));
vi.mock('next/cache', () => ({ refresh: mocks.refresh }));
vi.mock('@/lib/auth/access', () => ({ requireArea: mocks.area }));
vi.mock('@/lib/leases/settings', () => ({
  setLateFeesFor: mocks.lateFees,
  setOnlineFor: mocks.online,
}));
vi.mock('@/lib/autopay/settings', () => ({ stopAutopayOf: mocks.stop }));
vi.mock('@/lib/autopay/mail', () => ({ sendAutopayMails: mocks.mails }));
vi.mock('@/lib/mail/news', () => ({ sendAfterwards: mocks.afterwards }));
const { setLeaseLateFeesAction, setLeaseOnlineAction, stopAutopayAction } =
  await import('@/app/(manager)/payments/actions');

beforeEach(() => {
  vi.resetAllMocks();
  mocks.area.mockResolvedValue(session);
});

describe('what can be otherwise for one lease', () => {
  const ways = [
    ['late fees', setLeaseLateFeesAction, mocks.lateFees],
    ['online payments', setLeaseOnlineAction, mocks.online],
  ] as const;

  it.each(ways)('is set by whoever keeps the books: %s', async (_, action, set) => {
    expect(await action('lease', false)).toEqual({});
    expect(await action('lease', true)).toEqual({});
    expect(set.mock.calls).toEqual([
      [session, 'lease', false],
      [session, 'lease', true],
    ]);
    expect(mocks.area.mock.calls).toEqual([['MONEY'], ['MONEY']]);
    // The page shows it at once.
    expect(mocks.refresh).toHaveBeenCalledTimes(2);
  });

  it.each(ways)('takes only a yes for a yes: %s', async (_, action, set) => {
    await action(['lease'] as unknown as string, 'false' as unknown as boolean);
    expect(set).toHaveBeenCalledExactlyOnceWith(session, 'lease', false);
  });

  it.each(ways)('says why it can’t be: %s', async (_, action, set) => {
    set.mockRejectedValueOnce(new LeaseServiceError('Lease not found.'));
    expect(await action('lease', false)).toEqual({ problem: 'Lease not found.' });
    // Only that is for them to read.
    set.mockRejectedValueOnce(new Error('connection lost'));
    await expect(action('lease', false)).rejects.toThrow('connection lost');
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it.each(ways)('is nobody else’s to set: %s', async (_, action, set) => {
    mocks.area.mockRejectedValue(new Error('not theirs'));
    await expect(action('lease', false)).rejects.toThrow('not theirs');
    expect(set).not.toHaveBeenCalled();
  });
});

describe('a tenant’s autopay', () => {
  it('is turned off, and they get an email at once', async () => {
    mocks.stop.mockResolvedValue({ autopayId: 'autopay' });
    expect(await stopAutopayAction('alex', 'unit')).toEqual({ saved: true });
    expect(mocks.area).toHaveBeenCalledExactlyOnceWith('MONEY');
    expect(mocks.stop).toHaveBeenCalledExactlyOnceWith(session, {
      tenantId: 'alex',
      unitId: 'unit',
    });
    expect(mocks.afterwards).toHaveBeenCalledExactlyOnceWith(
      session,
      'Autopay email',
      expect.any(Function),
      { atOnce: true },
    );
    const send = mocks.afterwards.mock.calls[0][2] as (id: string, channel: object) => unknown;
    const channel = { mode: 'sandbox' };
    send('org', channel);
    expect(mocks.mails).toHaveBeenCalledExactlyOnceWith('org', channel, { autopayId: 'autopay' });
  });

  it('can be off by now, which is nobody’s news', async () => {
    mocks.stop.mockResolvedValue(null);
    expect(await stopAutopayAction('alex', 'unit')).toEqual({ saved: true });
    expect(mocks.afterwards).not.toHaveBeenCalled();
  });

  it('is nobody else’s to turn off', async () => {
    mocks.area.mockRejectedValue(new Error('not theirs'));
    await expect(stopAutopayAction('alex', 'unit')).rejects.toThrow('not theirs');
    expect(mocks.stop).not.toHaveBeenCalled();
  });
});
