import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  session: { organizationId: 'org', role: 'MANAGER', subjectId: 'jordan' },
  area: vi.fn(),
  change: vi.fn(),
  erase: vi.fn(),
  removal: vi.fn(),
  remove: vi.fn(),
}));
vi.mock('@/lib/auth/access', () => ({ requireArea: mocks.area }));
vi.mock('@/lib/maintenance/comments', () => ({
  changeComment: mocks.change,
  deleteComment: mocks.erase,
}));
vi.mock('@/lib/maintenance/remove', () => ({
  loadRepairRemoval: mocks.removal,
  deleteRepair: mocks.remove,
}));

import {
  deleteCommentAction,
  deleteRepairAction,
  loadRepairRemovalAction,
  saveCommentAction,
} from '@/app/(manager)/maintenance/actions';
import { MaintenanceError } from '@/lib/maintenance/error';

const text = (comment?: string) => {
  const data = new FormData();
  if (comment !== undefined) data.set('comment', comment);
  return data;
};
beforeEach(() => {
  vi.resetAllMocks();
  mocks.area.mockResolvedValue(mocks.session);
});

it('asks whether somebody may work on repairs before anything else', async () => {
  mocks.area.mockRejectedValue(new Error('not theirs'));
  for (const run of [
    () => saveCommentAction('c', text('x')),
    () => deleteCommentAction('c'),
    () => loadRepairRemovalAction('r'),
    () => deleteRepairAction('r', []),
  ])
    await expect(run()).rejects.toMatchObject({ message: 'not theirs' });
  expect(mocks.area.mock.calls).toEqual(Array(4).fill(['REPAIRS']));
  for (const one of [mocks.change, mocks.erase, mocks.removal, mocks.remove])
    expect(one).not.toHaveBeenCalled();
});

describe('a comment', () => {
  it('is saved, or says at its field why not', async () => {
    expect(await saveCommentAction('c', text('Called them'))).toEqual({ saved: true });
    expect(mocks.change).toHaveBeenCalledExactlyOnceWith(mocks.session, 'c', 'Called them');
    mocks.change.mockRejectedValueOnce(new MaintenanceError('Write a comment.', 'comment'));
    expect(await saveCommentAction('c', text())).toEqual({
      problems: { comment: 'Write a comment.' },
    });
    expect(mocks.change).toHaveBeenLastCalledWith(mocks.session, 'c', '');
    mocks.change.mockRejectedValueOnce(new MaintenanceError('This comment was deleted.'));
    expect(await saveCommentAction('c', text('x'))).toEqual({
      ...{ problems: {}, message: 'This comment was deleted.' },
    });
  });

  it('is deleted, or says why not', async () => {
    expect(await deleteCommentAction('c')).toEqual({});
    expect(mocks.erase).toHaveBeenCalledExactlyOnceWith(mocks.session, 'c');
    mocks.erase.mockRejectedValueOnce(new MaintenanceError('This comment was deleted.'));
    expect(await deleteCommentAction('c')).toEqual({ message: 'This comment was deleted.' });
  });

  it('leaves what nobody could have known to whoever asked', async () => {
    const fault = new Error('private database credentials');
    mocks.change.mockRejectedValue(fault);
    mocks.erase.mockRejectedValue(fault);
    await expect(saveCommentAction('c', text('x'))).rejects.toBe(fault);
    await expect(deleteCommentAction('c')).rejects.toBe(fault);
  });
});

it('deletes a repair with exactly what the question named', async () => {
  mocks.removal.mockResolvedValue({ kept: null, gone: ['2 photos'] });
  mocks.remove.mockResolvedValue({ deleted: true });
  expect(await loadRepairRemovalAction('r')).toEqual({ kept: null, gone: ['2 photos'] });
  expect(mocks.removal).toHaveBeenCalledExactlyOnceWith(mocks.session, 'r');
  expect(await deleteRepairAction('r', ['2 photos'])).toEqual({ deleted: true });
  // What reaches a server action can be anything.
  await deleteRepairAction('r', 'nonsense' as unknown as string[]);
  await deleteRepairAction('r', [2] as unknown as string[]);
  expect(mocks.remove.mock.calls.map(([, id, named]) => [id, named])).toEqual([
    ['r', ['2 photos']],
    ['r', []],
    ['r', ['2']],
  ]);
});
