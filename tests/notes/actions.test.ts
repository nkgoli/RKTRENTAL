import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { About } from '@/lib/notes/core';
import { NoteError } from '@/lib/notes/store';

const mocks = vi.hoisted(() => ({
  ...{ area: vi.fn(), team: vi.fn(), add: vi.fn(), change: vi.fn(), remove: vi.fn() },
}));
vi.mock('@/lib/auth/access', () => ({ requireArea: mocks.area, requireTeam: mocks.team }));
vi.mock('@/lib/notes/store', async (original) => ({
  ...(await original<typeof import('@/lib/notes/store')>()),
  ...{ addNote: mocks.add, changeNote: mocks.change, deleteNote: mocks.remove },
}));

const { addNoteAction, deleteNoteAction, saveNoteAction } =
  await import('@/components/notes/actions');

const morgan = { organizationId: 'org', subjectId: 'me', name: 'Morgan', role: 'MANAGER' };
const typed = (body: string) => {
  const form = new FormData();
  form.set('body', body);
  return form;
};
const alex = { tenantId: 'alex' };

beforeEach(() => {
  vi.resetAllMocks();
  mocks.area.mockResolvedValue(morgan);
  mocks.team.mockResolvedValue(morgan);
});

describe('whose work it is to write notes', () => {
  const each: [string, About, 'team' | 'area'][] = [
    ['a home', { unitId: 'home' }, 'team'],
    ['a building', { propertyId: 'maple' }, 'team'],
    ['a tenant', alex, 'area'],
    ['a lease', { leaseId: 'lease' }, 'area'],
    // It is written where that is, and so by whoever may write there.
    ['a home and a tenant', { unitId: 'home', ...alex }, 'area'],
  ];
  it.each(each)('is asked before anything else, about %s', async (_, about, guard) => {
    mocks[guard].mockRejectedValue(new Error('not theirs'));
    for (const run of [
      () => addNoteAction(about, typed('Hi')),
      () => addNoteAction(about, typed('')),
      () => saveNoteAction(about, 'note', typed('Hi')),
      () => deleteNoteAction(about, 'note'),
    ])
      await expect(run()).rejects.toMatchObject({ message: 'not theirs' });
    expect(mocks[guard].mock.calls).toEqual(Array(4).fill(guard === 'area' ? ['LEASING'] : []));
    for (const never of [
      ...[mocks.add, mocks.change, mocks.remove],
      mocks[guard === 'area' ? 'team' : 'area'],
    ])
      expect(never).not.toHaveBeenCalled();
  });
});

describe('a note', () => {
  const blank = { problems: { body: 'Write a note before saving.' } };

  it('is written down once it says something', async () => {
    expect(await addNoteAction(alex, typed(' \n '))).toEqual(blank);
    expect(mocks.add).not.toHaveBeenCalled();
    expect(await addNoteAction(alex, typed(' Two\ncats '))).toEqual({ saved: true });
    expect(mocks.add).toHaveBeenCalledExactlyOnceWith(morgan, alex, 'Two\ncats');
  });

  it('is put right, and deleted', async () => {
    expect(await saveNoteAction(alex, 'note', typed(''))).toEqual(blank);
    expect(mocks.change).not.toHaveBeenCalled();
    expect(await saveNoteAction(alex, 'note', typed(' Three cats '))).toEqual({ saved: true });
    const note = { id: 'note', about: alex };
    expect(mocks.change).toHaveBeenCalledExactlyOnceWith('org', note, 'Three cats');
    expect(await deleteNoteAction(alex, 'note')).toEqual({ message: undefined });
    expect(mocks.remove).toHaveBeenCalledExactlyOnceWith('org', note);
    // What isn't the name of a note is no way to find others.
    await deleteNoteAction(alex, { not: '' } as unknown as string);
    expect(mocks.remove.mock.lastCall![1].id).toBe('[object Object]');
  });

  it('can be gone by then, or what it is about', async () => {
    const [deleted, gone] = ['This note was deleted.', 'This home was deleted.'];
    mocks.add.mockRejectedValueOnce(new NoteError(gone));
    mocks.change.mockRejectedValueOnce(new NoteError(deleted));
    mocks.remove.mockRejectedValueOnce(new NoteError(deleted));
    const home = { unitId: 'home' };
    expect(await addNoteAction(home, typed('Hi'))).toEqual({ problems: {}, message: gone });
    expect(await saveNoteAction(home, 'note', typed('Hi'))).toEqual({
      ...{ problems: {}, message: deleted },
    });
    expect(await deleteNoteAction(home, 'note')).toEqual({ message: deleted });
    // Only that is for them to read.
    const lost = new Error('connection lost');
    for (const mock of [mocks.add, mocks.change, mocks.remove]) mock.mockRejectedValueOnce(lost);
    await expect(addNoteAction(home, typed('Hi'))).rejects.toBe(lost);
    await expect(saveNoteAction(home, 'note', typed('Hi'))).rejects.toBe(lost);
    await expect(deleteNoteAction(home, 'note')).rejects.toBe(lost);
  });
});
