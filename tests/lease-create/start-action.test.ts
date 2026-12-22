import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EsignError } from '@/lib/esign/types';
import { LeaseServiceError } from '@/lib/leases/service';
import { emptyDraft } from '@/lib/lease-create/types';

const mocks = vi.hoisted(() => ({
  save: vi.fn(),
  activate: vi.fn(),
  problem: vi.fn(),
  send: vi.fn(),
  current: vi.fn(),
  email: vi.fn(),
  channel: vi.fn(),
}));
vi.mock('@/lib/auth/access', () => ({
  requireManagerRole: async () => ({ organizationId: 'org', subjectId: 'me', name: 'Morgan' }),
}));
vi.mock('@/lib/esign/service', () => ({
  signingProblem: mocks.problem,
  sendLeaseForSignature: mocks.send,
  sentCopyIsCurrent: mocks.current,
  getLeaseSignStatus: vi.fn(),
}));
vi.mock('@/lib/esign/notify', () => ({ emailSigners: mocks.email }));
vi.mock('@/lib/mail/channel', () => ({ sessionChannel: mocks.channel }));
vi.mock('@/lib/lease-create/drafts', async () => ({
  coerceDraft: (await import('@/lib/lease-create/draft-model')).coerceDraft,
  saveLeaseDraft: mocks.save,
  activateDraftLease: mocks.activate,
}));
vi.mock('@/lib/lease-create/template-service', () => ({ TemplateError: class extends Error {} }));
const { emailSignersAction, prepareSigningAction, startLeaseAction } = await import(
  '@/app/(manager)/leases/new/actions'
);

const start = (send: boolean) =>
  startLeaseAction({ leaseId: 'lease', draft: emptyDraft(), send, basedOn: 'then' });
const off = { mode: 'off', reason: 'Email isn’t set up.' };
const live = { mode: 'live', origin: 'https://rentals.example', transport: {} };
const mailed = (state: string) => [
  { tenantId: 'ana', name: 'Ana', mail: { state, at: '2026-12-22T00:00:00.000Z', id: 'mail' } },
];

beforeEach(() => {
  vi.resetAllMocks();
  mocks.save.mockResolvedValue({ ok: true, leaseId: 'lease', savedAt: 'now' });
  mocks.problem.mockResolvedValue(null);
  mocks.activate.mockResolvedValue({ ok: true, id: 'lease' });
  mocks.current.mockResolvedValue(true);
  mocks.channel.mockResolvedValue(off);
});

describe('starting a lease', () => {
  it('starts it, then sends it', async () => {
    expect(await start(true)).toEqual({ ok: true, leaseId: 'lease', sent: true });
    expect(mocks.save.mock.calls[0][1]).toMatchObject({ leaseId: 'lease', basedOn: 'then' });
    expect(mocks.activate.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.send.mock.invocationCallOrder[0],
    );
  });

  it('starts it without sending, whoever can sign', async () => {
    mocks.problem.mockResolvedValue({ message: 'Ana can’t sign online yet.', field: 'tenantIds' });
    expect(await start(false)).toEqual({ ok: true, leaseId: 'lease', sent: false });
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it('starts nothing from a copy someone else has changed', async () => {
    const theirs = { leaseId: 'lease', savedAt: 'later' };
    mocks.save.mockResolvedValue({ ok: false, theirs });
    expect(await start(true)).toEqual({ conflict: theirs });
    expect(mocks.activate).not.toHaveBeenCalled();
  });

  it('starts nothing while someone who has to sign cannot', async () => {
    mocks.problem.mockResolvedValue({ message: 'Ana can’t sign online yet.', field: 'tenantIds' });
    expect(await start(true)).toMatchObject({ ok: false, message: 'Ana can’t sign online yet.' });
    expect(mocks.activate).not.toHaveBeenCalled();
  });

  it('says what is unfinished', async () => {
    const errors = { conflicts: 'Conflicting terms: Rent.' };
    mocks.activate.mockResolvedValue({ ok: false, errors });
    expect(await start(true)).toEqual({ ok: false, message: errors.conflicts, errors });
    mocks.activate.mockRejectedValue(new LeaseServiceError('This draft is no longer open.'));
    expect(await start(true)).toMatchObject({ ok: false, message: 'This draft is no longer open.' });
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it('is honest when the lease started but could not be sent', async () => {
    mocks.send.mockRejectedValue(new EsignError('Signing is not set up.'));
    expect(await start(true)).toEqual({
      ok: true,
      leaseId: 'lease',
      sent: false,
      message: 'Signing is not set up.',
    });
  });

  it('opens logins and emails everyone who signs, once emails can go out', async () => {
    // Without email nobody would get the link to a new login.
    await start(true);
    expect(mocks.problem.mock.calls[0][3]).toEqual({ invites: false });
    expect(mocks.send.mock.calls[0][3]).toEqual({ sentById: 'me', invites: false });
    expect(mocks.email).not.toHaveBeenCalled();

    mocks.channel.mockResolvedValue(live);
    mocks.email.mockResolvedValue(mailed('sent'));
    expect(await start(true)).toEqual({
      ok: true,
      leaseId: 'lease',
      sent: true,
      emailed: mailed('sent'),
    });
    expect(mocks.problem.mock.calls[1][3]).toEqual({ invites: true });
    expect(mocks.send.mock.calls[1][3]).toEqual({ sentById: 'me', invites: true });
    expect(mocks.email).toHaveBeenCalledWith(
      expect.objectContaining({ subjectId: 'me' }),
      'lease',
      live,
    );
  });

  it('says nobody was emailed when the emails fail, for the lease is out all the same', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.channel.mockResolvedValue(live);
    mocks.email.mockRejectedValue(new Error('connection lost'));
    expect(await start(true)).toEqual({ ok: true, leaseId: 'lease', sent: true });
    expect(await prepareSigningAction('lease')).toEqual({ ok: true });
    expect(error).toHaveBeenCalledTimes(2);
    error.mockRestore();
  });
});

describe('emailing who still has to sign', () => {
  beforeEach(() => mocks.channel.mockResolvedValue(live));

  it('tells what became of each email', async () => {
    mocks.email.mockResolvedValueOnce(mailed('sent'));
    expect(await emailSignersAction('lease')).toEqual({ ok: true, emailed: mailed('sent') });
    mocks.email.mockResolvedValueOnce(mailed('failed'));
    expect(await emailSignersAction('lease')).toEqual({
      message: 'The email to Ana failed.',
      emailed: mailed('failed'),
    });
    mocks.email.mockResolvedValueOnce([]);
    expect(await emailSignersAction('lease')).toMatchObject({ message: 'Everyone has signed.' });
  });

  it('emails nobody about a lease that has changed since, or without a mail server', async () => {
    mocks.current.mockResolvedValue(false);
    expect(await emailSignersAction('lease')).toEqual({
      message: 'The lease changed after it was sent. Send it again.',
    });
    mocks.channel.mockResolvedValue(off);
    expect(await emailSignersAction('lease')).toEqual({ message: off.reason });
    expect(mocks.email).not.toHaveBeenCalled();
  });
});
