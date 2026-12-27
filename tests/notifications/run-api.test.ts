import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  rents: vi.fn(),
  channel: vi.fn(),
  notices: vi.fn(),
  archives: vi.fn(),
  fees: vi.fn(),
  accounts: vi.fn(),
  methods: vi.fn(),
  payments: vi.fn(),
  autopay: vi.fn(),
  told: vi.fn(),
  deposits: vi.fn(),
  repairs: vi.fn(),
  messages: vi.fn(),
  outbox: vi.fn(async () => []),
}));
vi.mock('@/lib/auth/server-session', () => ({ getSession: mocks.session }));
vi.mock('@/lib/mail/channel', () => ({ sessionChannel: mocks.channel }));
vi.mock('@/lib/leases/steps', () => ({ beginRentChanges: mocks.rents }));
vi.mock('@/lib/autopay/take', () => ({ takeAutopay: mocks.autopay }));
vi.mock('@/lib/autopay/mail', () => ({ sendAutopayMails: mocks.told }));
vi.mock('@/lib/deposits/news', () => ({ remindOfDeposits: mocks.deposits }));
vi.mock('@/lib/maintenance/news', () => ({ sendRepairMails: mocks.repairs }));
vi.mock('@/lib/messages/news', () => ({ sendMessageMails: mocks.messages }));
vi.mock('@/lib/ledger/automatic-fees', () => ({ addLateFees: mocks.fees }));
vi.mock('@/lib/payments/accounts', () => ({ askAboutAccounts: mocks.accounts }));
vi.mock('@/lib/payments/methods', () => ({ askAboutMethods: mocks.methods }));
vi.mock('@/lib/ledger/unanswered', () => ({ askAboutPayments: mocks.payments }));
vi.mock('@/lib/notifications/run', () => ({ sendNotices: mocks.notices, UNDO_MS: 60_000 }));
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
  mocks.fees.mockResolvedValue(1);
  mocks.payments.mockResolvedValue(4);
  mocks.autopay.mockResolvedValue(3);
  mocks.told.mockResolvedValue({ considered: 3, sent: 3 });
  mocks.deposits.mockResolvedValue({ considered: 1, sent: 1 });
  mocks.repairs.mockResolvedValue({ considered: 5, sent: 5 });
  mocks.messages.mockResolvedValue({ considered: 7, sent: 7 });
});

afterEach(() => vi.useRealTimers());

describe('running what is due', () => {
  it('asks about payments, takes autopay’s rent, adds late fees, sends emails and stores signed leases for the manager’s own organization', async () => {
    // Autopay takes what isn't paid. A late fee is for what isn't, and so are the emails.
    mocks.autopay.mockImplementation(async () => (mocks.payments.mock.calls.length ? 3 : 0));
    mocks.fees.mockImplementation(async () => (mocks.autopay.mock.calls.length ? 1 : 0));
    mocks.notices.mockImplementation(async () => ({
      considered: 2,
      sent: mocks.fees.mock.calls.length ? 2 : 0,
    }));
    expect(await (await POST()).json()).toEqual({
      considered: 18,
      sent: 18,
      payments: 4,
      autopay: 3,
      lateFees: 1,
      archives,
    });
    for (const ask of [mocks.rents, mocks.accounts, mocks.methods, mocks.payments])
      expect(ask).toHaveBeenCalledExactlyOnceWith({ organizationId: 'org' });
    expect(mocks.autopay).toHaveBeenCalledExactlyOnceWith('org');
    expect(mocks.fees).toHaveBeenCalledExactlyOnceWith('org');
    for (const send of [mocks.told, mocks.notices, mocks.repairs, mocks.messages])
      expect(send).toHaveBeenCalledExactlyOnceWith('org', { mode: 'sandbox' });
    expect(mocks.deposits).toHaveBeenCalledExactlyOnceWith({ organizationId: 'org' });
    expect(mocks.archives).toHaveBeenCalledExactlyOnceWith('org');
  });

  it('writes to nobody at night', async () => {
    mocks.channel.mockResolvedValue({ mode: 'live' });
    vi.useFakeTimers({ now: new Date('2026-12-29T14:59:59Z') });
    expect(await (await POST()).json()).toEqual({
      considered: 0,
      sent: 0,
      stopped: 'Emails go out between 15:00 and 24:00 UTC.',
      payments: 4,
      autopay: 3,
      lateFees: 1,
      archives,
    });
    for (const send of [mocks.told, mocks.notices, mocks.deposits, mocks.repairs, mocks.messages])
      expect(send).not.toHaveBeenCalled();
    // A sandbox writes to nobody by day either.
    mocks.channel.mockResolvedValue({ mode: 'sandbox' });
    expect(await (await POST()).json()).toMatchObject({ sent: 18 });

    vi.setSystemTime(new Date('2026-12-29T15:00:00Z'));
    mocks.channel.mockResolvedValue({ mode: 'live' });
    expect(await (await POST()).json()).toMatchObject({ considered: 18, sent: 18 });
  });

  it('still adds late fees and stores signed leases when email isn’t set up', async () => {
    mocks.channel.mockResolvedValue({ mode: 'off', reason: 'Email isn’t set up.' });
    expect(await (await POST()).json()).toEqual({
      considered: 0,
      sent: 0,
      stopped: 'Email isn’t set up.',
      payments: 4,
      autopay: 3,
      lateFees: 1,
      archives,
    });
    expect(mocks.notices).not.toHaveBeenCalled();
  });

  it('leaves the other emails for later when the mail server gives up', async () => {
    mocks.told.mockResolvedValue({ considered: 3, sent: 1, stopped: 'SMTP_UNREACHABLE' });
    expect(await (await POST()).json()).toMatchObject({
      considered: 3,
      sent: 1,
      stopped: 'SMTP_UNREACHABLE',
    });
    expect(mocks.notices).not.toHaveBeenCalled();
    expect(mocks.deposits).not.toHaveBeenCalled();
  });

  it.each(['OWNER', 'TENANT', null])('is not for %s', async (role) => {
    mocks.session.mockResolvedValue(role && { ...manager, role });
    expect((await POST()).status).toBe(role ? 403 : 401);
    expect(mocks.notices).not.toHaveBeenCalled();
    expect(mocks.deposits).not.toHaveBeenCalled();
    expect(mocks.accounts).not.toHaveBeenCalled();
    expect(mocks.methods).not.toHaveBeenCalled();
    expect(mocks.payments).not.toHaveBeenCalled();
    expect(mocks.autopay).not.toHaveBeenCalled();
    expect(mocks.fees).not.toHaveBeenCalled();
    expect(mocks.archives).not.toHaveBeenCalled();
    expect((await GET()).status).toBe(role ? 403 : 401);
    expect(mocks.outbox).not.toHaveBeenCalled();
  });
});
