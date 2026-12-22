import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  channel: vi.fn(),
  notices: vi.fn(),
  archives: vi.fn(),
  outbox: vi.fn(async () => []),
}));
vi.mock('@/lib/auth/server-session', () => ({ getSession: mocks.session }));
vi.mock('@/lib/mail/channel', () => ({ sessionChannel: mocks.channel }));
vi.mock('@/lib/notifications/run', () => ({ sendNotices: mocks.notices }));
vi.mock('@/lib/esign/archive', () => ({ runLeaseArchiveSweep: mocks.archives }));
vi.mock('@/lib/db/client', () => ({ db: { emailDelivery: { findMany: mocks.outbox } } }));
import { GET } from '@/app/api/notifications/outbox/route';
import { POST } from '@/app/api/notifications/run/route';

const manager = { role: 'MANAGER', organizationId: 'org' };
const archives = [{ agreementId: 'pending-version', status: 'ARCHIVED' }];
beforeEach(() => {
  vi.clearAllMocks();
  mocks.session.mockResolvedValue(manager);
  mocks.channel.mockResolvedValue({ mode: 'sandbox' });
  mocks.notices.mockResolvedValue({ considered: 2, sent: 2 });
  mocks.archives.mockResolvedValue(archives);
});

afterEach(() => vi.useRealTimers());

describe('running what is due', () => {
  it('sends emails and stores signed leases for the manager’s own organization', async () => {
    expect(await (await POST()).json()).toEqual({ considered: 2, sent: 2, archives });
    expect(mocks.notices).toHaveBeenCalledExactlyOnceWith('org', { mode: 'sandbox' });
    expect(mocks.archives).toHaveBeenCalledExactlyOnceWith('org');
  });

  it('writes to nobody at night', async () => {
    mocks.channel.mockResolvedValue({ mode: 'live' });
    vi.useFakeTimers({ now: new Date('2026-12-29T14:59:59Z') });
    expect(await (await POST()).json()).toEqual({
      considered: 0,
      sent: 0,
      stopped: 'Emails go out between 15:00 and 24:00 UTC.',
      archives,
    });
    expect(mocks.notices).not.toHaveBeenCalled();
    // A sandbox writes to nobody by day either.
    mocks.channel.mockResolvedValue({ mode: 'sandbox' });
    expect(await (await POST()).json()).toMatchObject({ sent: 2 });

    vi.setSystemTime(new Date('2026-12-29T15:00:00Z'));
    mocks.channel.mockResolvedValue({ mode: 'live' });
    expect(await (await POST()).json()).toEqual({ considered: 2, sent: 2, archives });
  });

  it('still stores signed leases when email isn’t set up', async () => {
    mocks.channel.mockResolvedValue({ mode: 'off', reason: 'Email isn’t set up.' });
    expect(await (await POST()).json()).toEqual({
      considered: 0,
      sent: 0,
      stopped: 'Email isn’t set up.',
      archives,
    });
    expect(mocks.notices).not.toHaveBeenCalled();
  });

  it.each(['OWNER', 'TENANT', null])('is not for %s', async (role) => {
    mocks.session.mockResolvedValue(role && { ...manager, role });
    expect((await POST()).status).toBe(role ? 403 : 401);
    expect(mocks.notices).not.toHaveBeenCalled();
    expect(mocks.archives).not.toHaveBeenCalled();
    expect((await GET()).status).toBe(role ? 403 : 401);
    expect(mocks.outbox).not.toHaveBeenCalled();
  });
});
