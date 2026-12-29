import { beforeEach, expect, it, vi } from 'vitest';
import { ConditionError } from '@/lib/condition/core';

const mocks = vi.hoisted(() => ({
  ...{ role: vi.fn(), channel: vi.fn(), after: vi.fn(), load: vi.fn() },
  ...{ tellConfirmed: vi.fn(), tellSigned: vi.fn() },
}));
const store = vi.hoisted(() => ({
  ...{ startReport: vi.fn(), addRoom: vi.fn(), renameRoom: vi.fn(), moveRoom: vi.fn() },
  ...{ removeRoom: vi.fn(), addNote: vi.fn(), changeNote: vi.fn(), moveEntry: vi.fn() },
  ...{ removeEntry: vi.fn(), saveDay: vi.fn(), confirmReport: vi.fn() },
  ...{ signedOnPaper: vi.fn(), notOnPaper: vi.fn() },
}));
vi.mock('next/server', () => ({ after: mocks.after }));
vi.mock('@/lib/auth/access', () => ({ requireRole: mocks.role }));
vi.mock('@/lib/mail/channel', () => ({ sessionChannel: mocks.channel }));
vi.mock('@/lib/condition/load', () => ({ loadCondition: mocks.load }));
vi.mock('@/lib/condition/news', () => ({
  tellConfirmed: mocks.tellConfirmed,
  tellSigned: mocks.tellSigned,
}));
vi.mock('@/lib/condition/store', () => store);

const actions = await import('@/components/condition/actions');

const session = {
  ...{ organizationId: 'org', subjectId: 'me', role: 'HELPER', areas: ['REPAIRS'] },
  ...{ name: 'Robin Hale', email: 'robin@example.test', tenantId: null },
};
const person = { organizationId: 'org', side: 'LANDLORD', id: 'me', name: 'Robin Hale' };
const sandbox = { mode: 'sandbox', origin: 'https://app.test', transport: { name: 'mock' } };
const everything = [
  [() => actions.startReportAction('l1', 'move-out'), 'startReport', ['l1', 'MOVE_OUT']],
  [() => actions.addRoomAction('c1', 'Balcony'), 'addRoom', ['c1', 'Balcony']],
  [() => actions.renameRoomAction('r1', 'Hall'), 'renameRoom', ['r1', 'Hall']],
  [() => actions.moveRoomAction('r1', 'up'), 'moveRoom', ['r1', 'up']],
  [() => actions.moveRoomAction('r1', 'down'), 'moveRoom', ['r1', 'down']],
  [() => actions.removeRoomAction('r1'), 'removeRoom', ['r1']],
  [() => actions.addNoteAction('r1', 'A chip'), 'addNote', ['r1', 'A chip']],
  [() => actions.changeNoteAction('e1', 'A dent'), 'changeNote', ['e1', 'A dent']],
  [() => actions.moveEntryAction('e1', 'r2'), 'moveEntry', ['e1', 'r2']],
  [() => actions.removeEntryAction('e1'), 'removeEntry', ['e1']],
  [() => actions.saveDayAction('c1', '2026-12-17'), 'saveDay', ['c1', '2026-12-17']],
  [() => actions.confirmReportAction('c1', 4), 'confirmReport', ['c1', 4]],
  [
    () => actions.signedOnPaperAction('c1', 4, ['Alex Rivera'], '2026-12-18'),
    'signedOnPaper',
    ['c1', 4, { names: ['Alex Rivera'], day: '2026-12-18' }],
  ],
  [() => actions.notOnPaperAction('c1'), 'notOnPaper', ['c1']],
] as const;

beforeEach(() => {
  vi.resetAllMocks();
  mocks.role.mockResolvedValue(session);
  mocks.channel.mockResolvedValue(sandbox);
});

it('asks who somebody is before anything else', async () => {
  mocks.role.mockRejectedValue(new Error('not theirs'));
  for (const [run] of everything)
    await expect(run()).rejects.toMatchObject({ message: 'not theirs' });
  await expect(actions.loadConditionAction('l1', 'move-in')).rejects.toThrow('not theirs');
  expect(mocks.role.mock.calls).toEqual(
    Array.from({ length: everything.length + 1 }, () => ['MANAGER', 'HELPER', 'TENANT']),
  );
  for (const work of [...Object.values(store), mocks.load, mocks.after])
    expect(work).not.toHaveBeenCalled();
});

it('passes on what either side wants', async () => {
  for (const [run, name, args] of everything) {
    expect(await run(), name).toEqual({ saved: true });
    expect(store[name], name).toHaveBeenLastCalledWith(person, ...args);
  }
  mocks.role.mockResolvedValue({ ...session, role: 'TENANT', tenantId: 't1' });
  await actions.changeNoteAction('e1', 'A dent');
  expect(store.changeNote).toHaveBeenLastCalledWith(
    { ...person, side: 'TENANT', id: 't1' },
    ...['e1', 'A dent'],
  );
});

it('says what is wrong, and is as good as gone for anybody else', async () => {
  for (const [run, name] of everything) {
    store[name].mockRejectedValueOnce(new ConditionError('Enter a valid date.'));
    expect(await run(), name).toEqual({ message: 'Enter a valid date.' });
    store[name].mockRejectedValueOnce(new Error('The database is down.'));
    await expect(run(), name).rejects.toThrow('The database is down.');
  }
  expect(mocks.after).not.toHaveBeenCalled();
  vi.clearAllMocks();
  mocks.role.mockResolvedValue({ ...session, role: 'TENANT' });
  for (const [run] of everything)
    expect(await run()).toEqual({ message: 'This is gone. Reload the page.' });
  for (const work of Object.values(store)) expect(work).not.toHaveBeenCalled();
});

it('tells the other side once the page has its answer', async () => {
  const later = async () => {
    expect(mocks.after).toHaveBeenCalledTimes(1);
    await (mocks.after.mock.lastCall![0] as () => Promise<void>)();
    mocks.after.mockClear();
  };
  await actions.confirmReportAction('c1', 4);
  expect(mocks.channel).not.toHaveBeenCalled();
  await later();
  expect(mocks.channel).toHaveBeenLastCalledWith(person);
  expect(mocks.tellConfirmed.mock.calls).toEqual([[person, 'c1', sandbox]]);
  expect(mocks.tellSigned).not.toHaveBeenCalled();

  const sign = () => actions.signedOnPaperAction('c1', 4, ['Alex Rivera'], '2026-12-18');
  await sign();
  await later();
  expect(mocks.tellSigned.mock.calls).toEqual([[person, 'c1', sandbox]]);
  expect(mocks.tellConfirmed).toHaveBeenCalledTimes(1);

  mocks.channel.mockResolvedValue({ mode: 'off', reason: 'Email isn’t set up.' });
  await sign();
  await later();
  expect(mocks.tellSigned).toHaveBeenCalledTimes(1);

  // Nothing else is worth an email, and one that fails doesn't take anything back.
  for (const [run, name] of everything.filter(([, one]) => !/^(confirm|signed)/.test(one))) {
    await run();
    expect(mocks.after, name).not.toHaveBeenCalled();
  }
  const kept = vi.spyOn(console, 'error').mockImplementation(() => {});
  mocks.channel.mockRejectedValue(new Error('no server'));
  expect(await sign()).toEqual({ saved: true });
  await later();
  expect(kept).toHaveBeenCalledTimes(1);
  kept.mockRestore();
});
