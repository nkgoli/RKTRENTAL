import { beforeEach, describe, expect, it, vi } from 'vitest';

const session = {
  ...{ subjectId: 'jordan', organizationId: 'mills', role: 'MANAGER', name: 'Jordan Mills' },
  ...{ email: 'jordan@old.example', authVersion: 7, several: true, issuedAt: 1, expiresAt: 900 },
};
const channel = { mode: 'sandbox', origin: 'https://rentals.example', transport: {} };
const mocks = vi.hoisted(() => ({
  requireTeam: vi.fn(),
  accountsOf: vi.fn(),
  changePassword: vi.fn(),
  askForEmail: vi.fn(),
  confirmEmail: vi.fn(),
  tell: vi.fn(),
  startSession: vi.fn(),
  sessionChannel: vi.fn(),
  afterwards: vi.fn(),
  revalidate: vi.fn(),
}));
vi.mock('next/cache', () => ({ revalidatePath: mocks.revalidate }));
vi.mock('@/lib/auth/access', () => ({ requireTeam: mocks.requireTeam }));
vi.mock('@/lib/auth/logins', () => ({ accountsOf: mocks.accountsOf }));
vi.mock('@/lib/auth/own-login', () => ({
  changePassword: mocks.changePassword,
  askForEmail: mocks.askForEmail,
  confirmEmail: mocks.confirmEmail,
  tellLoginChanged: mocks.tell,
}));
vi.mock('@/lib/auth/server-session', () => ({ startSession: mocks.startSession }));
vi.mock('@/lib/mail/channel', () => ({ sessionChannel: mocks.sessionChannel }));
vi.mock('@/lib/mail/news', () => ({ sendAfterwards: mocks.afterwards }));

import {
  askForEmailAction,
  changePasswordAction,
  confirmEmailAction,
} from '@/app/(manager)/own-login';

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
};
const other = { subjectId: 'renting', authVersion: 8 };
const own = { subjectId: 'jordan', authVersion: 8 };

beforeEach(() => {
  vi.resetAllMocks();
  mocks.requireTeam.mockResolvedValue(session);
  mocks.sessionChannel.mockResolvedValue(channel);
  mocks.accountsOf.mockResolvedValue([other, own]);
});
/** This browser goes on, for no longer than it would have, and the old email hears of it. */
async function goesOn(email: string, told: string | null) {
  expect(mocks.accountsOf).toHaveBeenCalledExactlyOnceWith({ subjectId: 'jordan', email });
  expect(mocks.startSession).toHaveBeenCalledExactlyOnceWith(own, { until: 900 });
  expect(mocks.revalidate).toHaveBeenCalledExactlyOnceWith('/', 'layout');
  expect(mocks.afterwards).toHaveBeenCalledOnce();
  const [who, , send, options] = mocks.afterwards.mock.calls[0]!;
  expect([who, options]).toEqual([session, { atOnce: true }]);
  await send('mills', channel);
  expect(mocks.tell).toHaveBeenCalledExactlyOnceWith(session, told, channel);
}
function staysAsItWas() {
  for (const mock of [mocks.startSession, mocks.revalidate, mocks.afterwards])
    expect(mock).not.toHaveBeenCalled();
}

describe('changing one’s own login', () => {
  it('stays signed in here with a new password', async () => {
    mocks.changePassword.mockResolvedValue({ saved: true });
    const data = form({ current: ' the old one ', chosen: 'a new long one' });
    expect(await changePasswordAction(data)).toEqual({ saved: true });
    expect(mocks.changePassword).toHaveBeenCalledExactlyOnceWith(session, {
      current: ' the old one ',
      chosen: 'a new long one',
    });
    await goesOn('jordan@old.example', null);
  });

  it('stays signed in here with a new email, once its code is back', async () => {
    mocks.confirmEmail.mockResolvedValue({ saved: { email: 'jordan@new.example' } });
    expect(await confirmEmailAction('token', form({ code: '123 456' }))).toEqual({
      saved: { email: 'jordan@new.example' },
    });
    expect(mocks.confirmEmail).toHaveBeenCalledExactlyOnceWith(session, {
      token: 'token',
      code: '123 456',
    });
    await goesOn('jordan@new.example', 'jordan@new.example');
  });

  it('asks for the code first, or changes the email where no emails go out', async () => {
    const data = form({ email: 'jordan@new.example', password: 'the old one' });
    const sent = { sent: { token: 'token', email: 'jordan@new.example', signing: false } };
    mocks.askForEmail.mockResolvedValueOnce(sent);
    expect(await askForEmailAction(data)).toEqual(sent);
    expect(mocks.askForEmail).toHaveBeenCalledExactlyOnceWith(
      session,
      { email: 'jordan@new.example', password: 'the old one' },
      channel,
    );
    staysAsItWas();

    const saved = { saved: { email: 'jordan@new.example', signing: true } };
    mocks.askForEmail.mockResolvedValueOnce(saved);
    expect(await askForEmailAction(data)).toEqual(saved);
    await goesOn('jordan@new.example', 'jordan@new.example');
  });

  it('changes nothing when it is refused, whatever was sent', async () => {
    const refused = { problems: {}, message: 'No.' };
    mocks.changePassword.mockResolvedValue(refused);
    mocks.askForEmail.mockResolvedValue(refused);
    mocks.confirmEmail.mockResolvedValue(refused);
    const nothing = form({});
    expect(await changePasswordAction(nothing)).toEqual(refused);
    expect(await askForEmailAction(nothing)).toEqual(refused);
    expect(await confirmEmailAction(undefined as unknown as string, nothing)).toEqual(refused);
    expect(mocks.changePassword.mock.calls[0]![1]).toEqual({ current: '', chosen: '' });
    expect(mocks.askForEmail.mock.calls[0]![1]).toEqual({ email: '', password: '' });
    expect(mocks.confirmEmail.mock.calls[0]![1]).toEqual({ token: 'undefined', code: '' });
    staysAsItWas();
  });

  it('is for the team only', async () => {
    mocks.requireTeam.mockRejectedValue(new Error('NEXT_REDIRECT'));
    const nothing = form({});
    for (const action of [
      () => changePasswordAction(nothing),
      () => askForEmailAction(nothing),
      () => confirmEmailAction('token', nothing),
    ])
      await expect(action()).rejects.toThrow('NEXT_REDIRECT');
    for (const mock of [mocks.changePassword, mocks.askForEmail, mocks.confirmEmail])
      expect(mock).not.toHaveBeenCalled();
  });

  it('signs nobody in whose login is gone by then', async () => {
    mocks.changePassword.mockResolvedValue({ saved: true });
    mocks.accountsOf.mockResolvedValue([other]);
    expect(await changePasswordAction(form({}))).toEqual({ saved: true });
    expect(mocks.startSession).not.toHaveBeenCalled();
  });
});
