import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TenantServiceError } from '@/lib/tenants/service';

const mocks = vi.hoisted(() => ({
  ...{ area: vi.fn(), refresh: vi.fn(), afterwards: vi.fn(), mails: vi.fn() },
  ...{ off: vi.fn(), changeNote: vi.fn(), deleteNote: vi.fn(), remind: vi.fn() },
  ...{ removal: vi.fn(), erase: vi.fn(), choices: vi.fn(), merge: vi.fn() },
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), refresh: mocks.refresh }));
vi.mock('@/lib/auth/access', () => ({ requireArea: mocks.area }));
vi.mock('@/lib/mail/news', () => ({ sendAfterwards: mocks.afterwards }));
vi.mock('@/lib/autopay/mail', () => ({ sendAutopayMails: mocks.mails }));
vi.mock('@/lib/tenants/login', () => ({ turnOffLogin: mocks.off }));
vi.mock('@/lib/tenants/removal', () => ({
  loadTenantRemoval: mocks.removal,
  deleteTenant: mocks.erase,
}));
vi.mock('@/lib/tenants/merge', () => ({ mergeChoices: mocks.choices, mergeTenant: mocks.merge }));
vi.mock('@/lib/tenants/service', async (original) => ({
  ...(await original<typeof import('@/lib/tenants/service')>()),
  changeTenantNote: mocks.changeNote,
  deleteTenantNote: mocks.deleteNote,
}));
vi.mock('@/lib/notifications/preference', () => ({ setReminders: mocks.remind }));

const {
  deleteNoteAction,
  deleteTenantAction,
  loadMergeChoicesAction,
  loadTenantRemovalAction,
  mergeTenantAction,
  saveNoteAction,
  turnOffLoginAction,
} = await import('@/app/(manager)/tenants/actions');
const { setRemindersAction } = await import('@/app/(manager)/notifications/actions');

const manager = { organizationId: 'org', subjectId: 'me', name: 'Morgan', role: 'MANAGER' };
const leasing = { ...manager, role: 'HELPER', areas: ['LEASING'] };
const typed = (fields: Record<string, string>) => {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.set(name, value);
  return form;
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.area.mockResolvedValue(manager);
});

it('asks whether tenants are somebody’s work before anything else', async () => {
  mocks.area.mockRejectedValue(new Error('not theirs'));
  for (const run of [
    () => saveNoteAction('alex', 'note', typed({ body: 'Hi' })),
    () => deleteNoteAction('alex', 'note'),
    () => turnOffLoginAction('alex'),
    () => loadTenantRemovalAction('alex'),
    () => deleteTenantAction('alex', []),
    () => loadMergeChoicesAction('alex'),
    () => mergeTenantAction('alex', typed({ into: 'twin' })),
    () => setRemindersAction('alex', 'EMAIL', true),
  ])
    await expect(run()).rejects.toMatchObject({ message: 'not theirs' });
  // Rent is asked for by whoever keeps the books.
  expect(mocks.area.mock.calls).toEqual([...Array(7).fill(['LEASING']), ['MONEY']]);
  for (const name of [
    ...(['off', 'changeNote', 'deleteNote', 'remind', 'removal', 'erase'] as const),
    ...(['choices', 'merge'] as const),
  ])
    expect(mocks[name], name).not.toHaveBeenCalled();
});

describe('a note', () => {
  it('is put right, once something is written', async () => {
    expect(await saveNoteAction('alex', 'note', typed({ body: ' \n ' }))).toEqual({
      problems: { body: 'Write a note before saving.' },
    });
    expect(mocks.changeNote).not.toHaveBeenCalled();
    expect(await saveNoteAction('alex', 'note', typed({ body: ' Two\ncats ' }))).toEqual({
      saved: true,
    });
    const note = { id: 'note', tenantId: 'alex' };
    expect(mocks.changeNote).toHaveBeenCalledExactlyOnceWith('org', note, 'Two\ncats');
    expect(await deleteNoteAction('alex', 'note')).toEqual({ message: undefined });
    expect(mocks.deleteNote).toHaveBeenCalledExactlyOnceWith('org', note);
  });

  it('can be gone by then', async () => {
    const gone = new TenantServiceError('This note was deleted.');
    mocks.changeNote.mockRejectedValueOnce(gone);
    mocks.deleteNote.mockRejectedValueOnce(gone);
    const message = 'This note was deleted.';
    expect(await saveNoteAction('alex', 'note', typed({ body: 'Hi' }))).toEqual({
      ...{ problems: {}, message },
    });
    expect(await deleteNoteAction('alex', 'note')).toEqual({ message });
    // Only that is for them to read.
    mocks.changeNote.mockRejectedValueOnce(new Error('connection lost'));
    await expect(saveNoteAction('alex', 'note', typed({ body: 'Hi' }))).rejects.toMatchObject({
      message: 'connection lost',
    });
  });
});

describe('a login that is turned off', () => {
  it('ends autopay, which the tenant is told by email', async () => {
    mocks.off.mockResolvedValue({ autopays: ['first', 'second'] });
    expect(await turnOffLoginAction('alex')).toEqual({ saved: true });
    expect(mocks.off).toHaveBeenCalledExactlyOnceWith(manager, 'alex');
    const channel = { mode: 'sandbox' };
    for (const [session, what, send, how] of mocks.afterwards.mock.calls) {
      expect([session, what, how]).toEqual([manager, 'Autopay email', { atOnce: true }]);
      send('org', channel);
    }
    expect(mocks.mails.mock.calls).toEqual([
      ['org', channel, { autopayId: 'first' }],
      ['org', channel, { autopayId: 'second' }],
    ]);
  });

  it('is no news where there was no autopay, or no login by then', async () => {
    mocks.off.mockResolvedValueOnce({ autopays: [] });
    mocks.off.mockResolvedValueOnce(null);
    for (let n = 0; n < 2; n++) expect(await turnOffLoginAction('alex')).toEqual({ saved: true });
    expect(mocks.afterwards).not.toHaveBeenCalled();
  });
});

describe('deleting and merging tenants', () => {
  it('names how they pay only to whoever sees the books', async () => {
    const removal = { kept: [], gone: ['1 note'] };
    mocks.removal.mockResolvedValue(removal);
    mocks.erase.mockResolvedValue({ deleted: true });
    mocks.merge.mockResolvedValue({ saved: true, tenantId: 'twin' });
    for (const who of [manager, leasing]) {
      vi.clearAllMocks();
      mocks.area.mockResolvedValue(who);
      const options = { money: who === manager };
      expect(await loadTenantRemovalAction('alex')).toBe(removal);
      expect(mocks.removal).toHaveBeenCalledExactlyOnceWith('org', 'alex', options);
      expect(await deleteTenantAction('alex', ['1 note'])).toEqual({ deleted: true });
      expect(mocks.erase).toHaveBeenCalledExactlyOnceWith('org', 'alex', ['1 note'], options);
      const into = typed({ into: 'twin' });
      expect(await mergeTenantAction('alex', into)).toEqual({ saved: true, tenantId: 'twin' });
      expect(mocks.merge).toHaveBeenCalledExactlyOnceWith(who, 'alex', 'twin', options);
    }
  });

  it('takes nothing for an answer that wasn’t given', async () => {
    await deleteTenantAction('alex', undefined as unknown as string[]);
    expect(mocks.erase.mock.lastCall![2]).toEqual([]);
    await mergeTenantAction('alex', typed({}));
    expect(mocks.merge.mock.lastCall![2]).toBe('');
    const choices = { login: null, others: [] };
    mocks.choices.mockResolvedValue(choices);
    expect(await loadMergeChoicesAction('alex')).toBe(choices);
    expect(mocks.choices).toHaveBeenCalledExactlyOnceWith('org', 'alex');
  });
});

describe('how a tenant is reminded of rent', () => {
  it('is set for each way, and shown at once', async () => {
    mocks.remind.mockResolvedValue(true);
    expect(await setRemindersAction('alex', 'EMAIL', false)).toEqual({});
    expect(await setRemindersAction('alex', 'SMS', true)).toEqual({});
    // Nobody gets texts unless somebody said yes.
    await setRemindersAction('alex', 'SMS', 'false' as unknown as boolean);
    expect(mocks.remind.mock.calls).toEqual([
      ['org', 'alex', 'EMAIL', false],
      ['org', 'alex', 'SMS', true],
      ['org', 'alex', 'SMS', false],
    ]);
    expect(mocks.refresh).toHaveBeenCalledTimes(3);
  });

  it('can’t be set for somebody who is gone', async () => {
    mocks.remind.mockResolvedValue(false);
    expect(await setRemindersAction('alex', 'EMAIL', true)).toEqual({
      problem: 'This tenant was deleted.',
    });
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
});
