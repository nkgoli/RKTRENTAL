import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  save: vi.fn(),
  remove: vi.fn(),
  invite: vi.fn(),
  turnOff: vi.fn(),
  channel: vi.fn(),
  setOwner: vi.fn(),
  find: vi.fn(),
}));
vi.mock('@/lib/auth/access', () => ({ requireManagerRole: mocks.session }));
vi.mock('@/lib/mail/channel', () => ({ sessionChannel: mocks.channel }));
vi.mock('@/lib/db/client', () => ({ db: { user: { findFirstOrThrow: mocks.find } } }));
vi.mock('@/lib/properties/data', () => ({
  propertiesDb: (organizationId: string) => ({
    setOwner: (...given: string[]) => mocks.setOwner(organizationId, ...given),
  }),
}));
vi.mock('@/lib/owners/service', async (original) => ({
  ...(await original<typeof import('@/lib/owners/service')>()),
  saveOwner: mocks.save,
  removeOwner: mocks.remove,
  inviteOwner: mocks.invite,
  turnOffOwnerLogin: mocks.turnOff,
}));

import {
  chooseOwnerAction,
  inviteOwnerAction,
  removeOwnerAction,
  saveOwnerAction,
  turnOffOwnerLoginAction,
} from '@/app/(manager)/owners/actions';
import { AccountError, EmailTakenError } from '@/lib/auth/accounts';
import { MailPaceError } from '@/lib/mail/pace';

const session = { organizationId: 'org', subjectId: 'manager', name: 'Jordan', role: 'MANAGER' };
const olive = { id: 'olive', name: 'Olive', email: 'olive@example.test' };
const form = (email = olive.email) => {
  const data = new FormData();
  data.set('name', olive.name);
  data.set('email', email);
  // Whoever fills in the form does not get to say whose organization it is.
  data.set('organizationId', 'somebody-else');
  return data;
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.session.mockResolvedValue(session);
  mocks.channel.mockResolvedValue({ mode: 'sandbox', origin: 'http://x' });
});

describe('owner actions', () => {
  it('are for managers only', async () => {
    mocks.session.mockRejectedValue(new Error('NEXT_REDIRECT'));
    for (const run of [
      () => saveOwnerAction(null, form()),
      () => inviteOwnerAction('olive'),
      () => removeOwnerAction('olive'),
      () => turnOffOwnerLoginAction('olive'),
      () => chooseOwnerAction('maple', 'olive'),
    ])
      await expect(run()).rejects.toThrow('NEXT_REDIRECT');
    for (const write of [
      ...[mocks.save, mocks.remove, mocks.invite],
      ...[mocks.turnOff, mocks.setOwner],
    ])
      expect(write).not.toHaveBeenCalled();
  });

  it('save what was entered, or say which field is wrong', async () => {
    mocks.save.mockResolvedValue(olive);
    expect(await saveOwnerAction(null, form())).toEqual({ owner: olive });
    expect(mocks.save).toHaveBeenCalledWith('org', null, { ...olive, id: undefined, phone: null });
    await saveOwnerAction('olive', form());
    expect(mocks.save).toHaveBeenLastCalledWith('org', 'olive', expect.anything());

    mocks.save.mockClear();
    expect(await saveOwnerAction(null, form('nowhere'))).toEqual({
      problems: { email: 'Enter a valid email.' },
    });
    expect(mocks.save).not.toHaveBeenCalled();

    mocks.save.mockRejectedValueOnce(new EmailTakenError('Jordan already uses this email.'));
    expect(await saveOwnerAction(null, form())).toEqual({
      problems: { email: 'Jordan already uses this email.' },
    });
    mocks.save.mockRejectedValueOnce(new AccountError('Owner not found.'));
    expect(await saveOwnerAction('gone', form())).toEqual({
      problems: {},
      message: 'Owner not found.',
    });
    mocks.save.mockRejectedValueOnce(new Error('connection lost'));
    await expect(saveOwnerAction(null, form())).rejects.toThrow('connection lost');
  });

  it('invite by email, and say why when none went out', async () => {
    const sentAt = new Date('2026-12-22T12:00:00Z');
    mocks.invite.mockResolvedValue({ id: 'mail', status: 'RECORDED', sentAt, errorCode: null });
    expect(await inviteOwnerAction('olive')).toEqual({
      mail: { state: 'kept', at: sentAt.toISOString(), id: 'mail' },
    });
    expect(mocks.invite).toHaveBeenCalledWith(session, 'olive', expect.anything());
    for (const error of [
      new AccountError('They already have a login.'),
      new MailPaceError('Just sent. Try again in a minute.'),
    ]) {
      mocks.invite.mockRejectedValueOnce(error);
      expect(await inviteOwnerAction('olive')).toEqual({ message: error.message });
    }
    mocks.channel.mockResolvedValue({ mode: 'off', reason: 'Email isn’t set up.' });
    mocks.invite.mockClear();
    expect(await inviteOwnerAction('olive')).toEqual({ message: 'Email isn’t set up.' });
    expect(mocks.invite).not.toHaveBeenCalled();
  });

  it('remove, or say why somebody has to stay', async () => {
    expect(await removeOwnerAction('olive')).toEqual({});
    expect(mocks.remove).toHaveBeenCalledWith('org', 'olive');
    const reason = 'They own a property or were sent a lease.';
    mocks.remove.mockRejectedValueOnce(new AccountError(reason));
    expect(await removeOwnerAction('olive')).toEqual({ message: reason });
    mocks.remove.mockRejectedValueOnce(new Error('connection lost'));
    await expect(removeOwnerAction('olive')).rejects.toThrow('connection lost');
  });

  it('turn a login off, or say why not', async () => {
    expect(await turnOffOwnerLoginAction('olive')).toEqual({});
    expect(mocks.turnOff).toHaveBeenCalledExactlyOnceWith('org', 'olive');
    mocks.turnOff.mockRejectedValueOnce(new AccountError('Owner not found.'));
    expect(await turnOffOwnerLoginAction('nobody')).toEqual({ message: 'Owner not found.' });
    mocks.turnOff.mockRejectedValueOnce(new Error('connection lost'));
    await expect(turnOffOwnerLoginAction('olive')).rejects.toThrow('connection lost');
    expect(mocks.remove).not.toHaveBeenCalled();
  });

  it('answer with who signs once an owner is chosen', async () => {
    mocks.setOwner.mockResolvedValue({ ok: true, id: 'maple' });
    const found = { name: 'Olive', email: olive.email, role: 'OWNER' };
    mocks.find.mockResolvedValue({ ...found, organization: { name: 'Harbor Homes' } });
    expect(await chooseOwnerAction('maple', 'olive')).toEqual({
      owner: { ...found, you: false },
      company: 'Harbor Homes',
    });
    expect(mocks.setOwner).toHaveBeenCalledWith('org', 'maple', 'olive');
    expect(mocks.find).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'olive', organizationId: 'org' } }),
    );
    expect(await chooseOwnerAction('maple', 'manager')).toMatchObject({ owner: { you: true } });

    mocks.setOwner.mockResolvedValue({ ok: false, errors: { _form: 'Property not found' } });
    expect(await chooseOwnerAction('gone', 'olive')).toEqual({ message: 'Property not found' });
  });
});
