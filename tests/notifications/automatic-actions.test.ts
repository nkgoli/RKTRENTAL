import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  session: { organizationId: 'org', subjectId: 'jordan', role: 'MANAGER' },
  channel: vi.fn(),
  set: vi.fn(),
  send: vi.fn(),
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/auth/access', () => ({ requireManagerRole: async () => mocks.session }));
vi.mock('@/lib/mail/channel', () => ({ sessionChannel: mocks.channel }));
vi.mock('@/lib/notifications/settings', () => ({ setNotice: mocks.set }));
vi.mock('@/lib/notifications/run', () => ({ sendNotices: mocks.send }));
import { setNoticeAction } from '@/app/(manager)/notifications/automatic/actions';

beforeEach(() => vi.clearAllMocks());

it('leaves real emails to the hourly round, and shows a sandbox’s at once', async () => {
  mocks.channel.mockResolvedValue({ mode: 'live' });
  expect(await setNoticeAction('RENT_DUE', true)).toEqual({});
  expect(mocks.set).toHaveBeenLastCalledWith(mocks.session, 'RENT_DUE', true);
  expect(mocks.send).not.toHaveBeenCalled();

  const sandbox = { mode: 'sandbox' };
  mocks.channel.mockResolvedValue(sandbox);
  await setNoticeAction('RENT_DUE', true);
  expect(mocks.send).toHaveBeenCalledExactlyOnceWith('org', sandbox);
  await setNoticeAction('RENT_DUE', false);
  expect(mocks.send).toHaveBeenCalledOnce();
});

it('turns nothing on that could not be sent, and everything off', async () => {
  mocks.channel.mockResolvedValue({ mode: 'off', reason: 'Email isn’t set up.' });
  expect(await setNoticeAction('RENT_LATE', true)).toEqual({ problem: 'Email isn’t set up.' });
  expect(mocks.set).not.toHaveBeenCalled();
  expect(await setNoticeAction('RENT_LATE', false)).toEqual({});
  expect(mocks.set).toHaveBeenLastCalledWith(mocks.session, 'RENT_LATE', false);
});

it('takes no other kind of email', async () => {
  mocks.channel.mockResolvedValue({ mode: 'live' });
  expect(await setNoticeAction('PASSWORD_RESET' as never, true)).toEqual({
    problem: 'Unknown email.',
  });
  expect(await setNoticeAction('RENT_DUE', 'yes' as never)).toEqual({ problem: 'Unknown email.' });
  expect(mocks.set).not.toHaveBeenCalled();
});
