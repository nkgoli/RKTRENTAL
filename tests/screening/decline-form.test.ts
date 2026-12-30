import { beforeEach, expect, it, vi } from 'vitest';
import { ScreeningError } from '@/lib/screening/review';

const mocks = vi.hoisted(() => ({
  ...{ area: vi.fn(), channel: vi.fn(), company: vi.fn(), write: vi.fn() },
}));
vi.mock('@/lib/auth/access', () => ({ requireArea: mocks.area }));
vi.mock('@/lib/mail/channel', async (original) => ({
  ...(await original<typeof import('@/lib/mail/channel')>()),
  sessionChannel: mocks.channel,
}));
vi.mock('@/lib/company/load', async (original) => ({
  ...(await original<typeof import('@/lib/company/load')>()),
  loadCompany: mocks.company,
}));
vi.mock('@/lib/screening/decline', async (original) => ({
  ...(await original<typeof import('@/lib/screening/decline')>()),
  declining: mocks.write,
}));

const { declineFormAction } = await import('@/app/(manager)/leasing/actions');

const session = { organizationId: 'org', subjectId: 'me', role: 'MANAGER', zone: 'America/Denver' };
const people = [{ id: 'bo' }];

beforeEach(() => {
  vi.resetAllMocks();
  mocks.area.mockResolvedValue(session);
  mocks.channel.mockResolvedValue({ mode: 'off', reason: 'Email isn’t set up.' });
  mocks.company.mockResolvedValue({ name: 'Harbor Homes' });
  mocks.write.mockResolvedValue(people);
});

it('suggests letters with the days of whoever is about to write them', async () => {
  expect(await declineFormAction(['bo'])).toEqual({
    ...{ people, sender: { name: 'Harbor Homes' }, noMail: 'Email isn’t set up.' },
  });
  expect(mocks.area).toHaveBeenCalledExactlyOnceWith('LEASING');
  expect(mocks.write).toHaveBeenCalledExactlyOnceWith('org', ['bo'], { zone: 'America/Denver' });
});

it('says so when they were decided on in the meantime', async () => {
  const decided = 'This application has been decided already.';
  mocks.write.mockRejectedValue(new ScreeningError(decided));
  expect(await declineFormAction(['bo'])).toMatchObject({ message: decided });
});
