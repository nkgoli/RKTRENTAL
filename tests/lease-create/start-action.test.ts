import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EsignError } from '@/lib/esign/types';
import { LeaseServiceError } from '@/lib/leases/service';
import { emptyDraft } from '@/lib/lease-create/types';

const mocks = vi.hoisted(() => ({
  save: vi.fn(),
  activate: vi.fn(),
  problem: vi.fn(),
  send: vi.fn(),
}));
vi.mock('@/lib/auth/access', () => ({
  requireManagerRole: async () => ({ organizationId: 'org', name: 'Morgan' }),
}));
vi.mock('@/lib/esign/service', () => ({
  signingProblem: mocks.problem,
  sendLeaseForSignature: mocks.send,
  getLeaseSignStatus: vi.fn(),
}));
vi.mock('@/lib/lease-create/drafts', async () => ({
  coerceDraft: (await import('@/lib/lease-create/draft-model')).coerceDraft,
  saveLeaseDraft: mocks.save,
  activateDraftLease: mocks.activate,
}));
vi.mock('@/lib/lease-create/template-service', () => ({ TemplateError: class extends Error {} }));
const { startLeaseAction } = await import('@/app/(manager)/leases/new/actions');

const start = (send: boolean) =>
  startLeaseAction({ leaseId: 'lease', draft: emptyDraft(), send, basedOn: 'then' });

beforeEach(() => {
  vi.resetAllMocks();
  mocks.save.mockResolvedValue({ ok: true, leaseId: 'lease', savedAt: 'now' });
  mocks.problem.mockResolvedValue(null);
  mocks.activate.mockResolvedValue({ ok: true, id: 'lease' });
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
});
