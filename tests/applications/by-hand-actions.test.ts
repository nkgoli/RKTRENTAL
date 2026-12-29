import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApplicationError } from '@/lib/applications/error';
import { InviteError } from '@/lib/leasing/invite';
import { ScreeningError } from '@/lib/screening/review';

const mocks = vi.hoisted(() => ({
  ...{ area: vi.fn(), homes: vi.fn(), add: vi.fn(), change: vi.fn(), withdraw: vi.fn() },
  ...{ reopen: vi.fn(), removal: vi.fn(), erase: vi.fn(), report: vi.fn(), unreport: vi.fn() },
  ...{ correct: vi.fn(), uninvite: vi.fn() },
}));
vi.mock('@/lib/auth/access', () => ({ requireArea: mocks.area }));
vi.mock('@/lib/applications/homes', () => ({ homesToLet: mocks.homes }));
vi.mock('@/lib/applications/change', () => ({
  addApplication: mocks.add,
  changeApplication: mocks.change,
  withdrawApplication: mocks.withdraw,
  reopenApplication: mocks.reopen,
}));
vi.mock('@/lib/applications/removal', () => ({
  loadApplicationRemoval: mocks.removal,
  deleteApplication: mocks.erase,
}));
vi.mock('@/lib/leasing/invite', async (original) => ({
  ...(await original<typeof import('@/lib/leasing/invite')>()),
  correctInvite: mocks.correct,
  withdrawInvite: mocks.uninvite,
}));
vi.mock('@/lib/screening/review', async (original) => ({
  ...(await original<typeof import('@/lib/screening/review')>()),
  recordReport: mocks.report,
  removeReport: mocks.unreport,
}));

const {
  deleteApplicationAction,
  homesToLetAction,
  loadApplicationRemovalAction,
  removeReportAction,
  reopenAction,
  saveApplicationAction,
  saveInvitationAction,
  saveReportAction,
  withdrawAction,
  withdrawInvitationAction,
} = await import('@/app/(manager)/leasing/actions');

const zone = 'America/Chicago';
const session = {
  ...{ organizationId: 'org', subjectId: 'me', role: 'HELPER', areas: ['LEASING'], zone },
};
const typed = (fields: Record<string, string> = {}) => {
  const form = new FormData();
  for (const [name, value] of Object.entries({
    ...{ name: 'Rosa Lind', home: 'unit', appliedOn: '2026-12-20', ...fields },
  }))
    form.set(name, value);
  return form;
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.area.mockResolvedValue(session);
});

it('asks whether applicants are somebody’s work before anything else', async () => {
  mocks.area.mockRejectedValue(new Error('not theirs'));
  for (const run of [
    () => homesToLetAction(),
    () => saveApplicationAction(null, typed()),
    () => saveApplicationAction('rosa', typed()),
    () => withdrawAction('rosa'),
    () => reopenAction('rosa'),
    () => loadApplicationRemovalAction('rosa'),
    () => deleteApplicationAction('rosa', []),
    () => saveReportAction('rosa', typed()),
    () => removeReportAction('rosa'),
    () => saveInvitationAction('iris', typed()),
    () => withdrawInvitationAction('iris'),
  ])
    await expect(run()).rejects.toMatchObject({ message: 'not theirs' });
  expect(mocks.area.mock.calls).toEqual(Array(11).fill(['LEASING']));
  for (const [name, work] of Object.entries(mocks))
    if (name !== 'area') expect(work, name).not.toHaveBeenCalled();
});

describe('an application that is typed in', () => {
  it('is entered or put right, by whether there is one', async () => {
    mocks.add.mockResolvedValue({ id: 'new' });
    expect(await saveApplicationAction(null, typed())).toEqual({ saved: true, id: 'new' });
    const facts = expect.objectContaining({ name: 'Rosa Lind', home: 'unit' });
    expect(mocks.add).toHaveBeenCalledExactlyOnceWith('org', facts);
    expect(mocks.change).not.toHaveBeenCalled();
    expect(await saveApplicationAction('rosa', typed())).toEqual({ saved: true, id: 'rosa' });
    expect(mocks.change).toHaveBeenCalledExactlyOnceWith('org', 'rosa', facts, { zone });
    expect(mocks.add).toHaveBeenCalledTimes(1);
  });

  it('is from now where it came in today, by the day it is for whoever types it', async () => {
    const evening = new Date('2026-12-21T02:00:00Z');
    vi.useFakeTimers({ now: evening, toFake: ['Date'] });
    try {
      mocks.add.mockResolvedValue({ id: 'new' });
      await saveApplicationAction(null, typed({ appliedOn: '2026-12-20' }));
      mocks.area.mockResolvedValue({ ...session, zone: undefined });
      await saveApplicationAction(null, typed({ appliedOn: '2026-12-20' }));
    } finally {
      vi.useRealTimers();
    }
    const [here, utc] = mocks.add.mock.calls.map(([, { applied }]) => applied.at);
    expect([here, utc]).toEqual([evening, new Date('2026-12-20T12:00:00Z')]);
  });

  it('says what is wrong with it, before or after it is looked up', async () => {
    expect(await saveApplicationAction(null, typed({ name: '', home: '' }))).toEqual({
      problems: { name: 'Enter the applicant’s full name.', home: 'Choose a home.' },
    });
    expect(mocks.add).not.toHaveBeenCalled();
    mocks.add.mockRejectedValueOnce(new ApplicationError('Choose a home.', 'home'));
    expect(await saveApplicationAction(null, typed())).toEqual({
      problems: { home: 'Choose a home.' },
    });
    mocks.change.mockRejectedValueOnce(new ApplicationError('This application is gone.'));
    expect(await saveApplicationAction('rosa', typed())).toEqual({
      ...{ problems: {}, message: 'This application is gone.' },
    });
    // Anything else is a fault, and no answer.
    mocks.change.mockRejectedValueOnce(new TypeError('broken'));
    await expect(saveApplicationAction('rosa', typed())).rejects.toBeInstanceOf(TypeError);
  });

  it('can stay for a home that is archived', async () => {
    mocks.homes.mockResolvedValue([]);
    await homesToLetAction();
    await homesToLetAction('unit');
    expect(mocks.homes.mock.calls).toEqual([
      ['org', { kept: undefined }],
      ['org', { kept: 'unit' }],
    ]);
  });
});

describe('a decision that is replaced or taken back', () => {
  it.each([
    ['withdrawn', withdrawAction, mocks.withdraw, session],
    ['opened again', reopenAction, mocks.reopen, 'org'],
    ['without its report', removeReportAction, mocks.unreport, 'org'],
  ])('is %s, or says why not', async (_name, action, work, whose) => {
    expect(await action('rosa')).toEqual({ saved: true });
    expect(work).toHaveBeenCalledExactlyOnceWith(whose, 'rosa');
    const message = 'This application has been decided already.';
    for (const refusal of [new ApplicationError(message), new ScreeningError(message)]) {
      work.mockRejectedValueOnce(refusal);
      expect(await action('rosa')).toEqual({ problems: {}, message });
    }
  });

  it('has the day a report was made, where the form asks for it', async () => {
    const made = () => mocks.report.mock.lastCall![2].madeOn;
    await saveReportAction('rosa', typed({ credit: '700', madeOn: '2026-12-20' }));
    expect(made()).toBe('2026-12-20');
    await saveReportAction('rosa', typed({ credit: '700', madeOn: '' }));
    expect(made()).toBe('');
    await saveReportAction('rosa', typed({ credit: '700' }));
    expect(made()).toBeUndefined();
    mocks.report.mockRejectedValueOnce(new ScreeningError('This date is in the future.', 'madeOn'));
    expect(await saveReportAction('rosa', typed({ credit: '700' }))).toEqual({
      problems: { madeOn: 'This date is in the future.' },
    });
  });
});

it('deletes only what the question named', async () => {
  const removal = { kept: null, gone: ['1 screening report'] };
  mocks.removal.mockResolvedValue(removal);
  expect(await loadApplicationRemovalAction('rosa')).toBe(removal);
  mocks.erase.mockResolvedValue({ deleted: true });
  expect(await deleteApplicationAction('rosa', removal.gone)).toEqual({ deleted: true });
  expect(mocks.erase).toHaveBeenCalledExactlyOnceWith('org', 'rosa', removal.gone);
  // Whoever writes to the server by themselves can send anything.
  await deleteApplicationAction('rosa', 'all of it' as never);
  expect(mocks.erase).toHaveBeenLastCalledWith('org', 'rosa', []);
});

describe('an invitation', () => {
  const iris = () => typed({ name: 'Iris Novak', email: 'iris@example.test' });

  it('is put right with what was typed, and says whether its link is a new one', async () => {
    for (const renewed of [true, false]) {
      mocks.correct.mockResolvedValueOnce(renewed);
      expect(await saveInvitationAction('iris', iris())).toEqual({ saved: true, renewed });
    }
    const person = { name: 'Iris Novak', email: 'iris@example.test', unitId: 'unit' };
    expect(mocks.correct.mock.calls).toEqual(Array(2).fill([session, 'iris', person]));
    // What a form leaves out is empty, and for the service to refuse.
    await saveInvitationAction('iris', new FormData());
    const nothing = { name: '', email: '', unitId: '' };
    expect(mocks.correct).toHaveBeenLastCalledWith(session, 'iris', nothing);
  });

  it('is taken back', async () => {
    expect(await withdrawInvitationAction('iris')).toEqual({ saved: true });
    expect(mocks.uninvite).toHaveBeenCalledExactlyOnceWith(session, 'iris');
  });

  it('says why not, at the field it is about', async () => {
    const clash = 'They have an invitation for this home already.';
    mocks.correct.mockRejectedValueOnce(new InviteError(clash, 'email'));
    expect(await saveInvitationAction('iris', iris())).toEqual({ problems: { email: clash } });
    const message = 'This application has already been submitted.';
    mocks.correct.mockRejectedValueOnce(new InviteError(message));
    mocks.uninvite.mockRejectedValueOnce(new InviteError(message));
    expect(await saveInvitationAction('iris', iris())).toEqual({ problems: {}, message });
    expect(await withdrawInvitationAction('iris')).toEqual({ problems: {}, message });
    // Anything else is a fault, and no answer.
    mocks.correct.mockRejectedValueOnce(new TypeError('broken'));
    mocks.uninvite.mockRejectedValueOnce(new TypeError('broken'));
    await expect(saveInvitationAction('iris', iris())).rejects.toBeInstanceOf(TypeError);
    await expect(withdrawInvitationAction('iris')).rejects.toBeInstanceOf(TypeError);
  });
});
