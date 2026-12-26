import type { PrismaClient } from '@prisma/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fixture = vi.hoisted(() => ({
  after: [] as (() => Promise<void>)[],
  wait: vi.fn(),
  sessionChannel: vi.fn(),
  mailChannel: vi.fn(),
}));
vi.mock('node:timers/promises', () => ({ setTimeout: fixture.wait }));
vi.mock('next/server', () => ({
  after: (run: () => Promise<void>) => void fixture.after.push(run),
}));
vi.mock('@/lib/mail/channel', () => ({
  sessionChannel: fixture.sessionChannel,
  mailChannel: fixture.mailChannel,
}));

import { forEachLandlord, goesOn, sendAfterwards } from '@/lib/mail/news';

const now = new Date('2026-12-28T17:00:00.000Z');
const ago = (...seconds: number[]) =>
  seconds.map((each) => ({ createdAt: new Date(now.getTime() - each * 1000) }));

beforeEach(() => {
  fixture.after.length = 0;
  for (const mock of [fixture.wait, fixture.sessionChannel, fixture.mailChannel]) mock.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe('what somebody writes in one go', () => {
  it('comes in one email, a minute after the last of it', () => {
    expect(goesOn(ago(59), now)).toBe(true);
    expect(goesOn(ago(60), now)).toBe(false);
    expect(goesOn(ago(200, 100, 10), now)).toBe(true);
    expect(goesOn([], now)).toBe(false);
  });

  it('and after five minutes in any case', () => {
    expect(goesOn(ago(299, 150, 10), now)).toBe(true);
    expect(goesOn(ago(300, 150, 10), now)).toBe(false);
  });
});

describe('emails after an answer', () => {
  const session = { organizationId: 'org' };
  const live = { mode: 'live' };
  const send = vi.fn();
  /** What happens once whoever wrote has their answer. */
  const goes = async (channel: object, options?: { atOnce: boolean }) => {
    fixture.sessionChannel.mockResolvedValue(channel);
    send.mockReset();
    sendAfterwards(session, 'Email about a message', send, options);
    expect(send).not.toHaveBeenCalled();
    await fixture.after.pop()!();
  };

  it('wait for what else is written, unless that can’t come', async () => {
    fixture.wait.mockImplementation(async () => expect(send).not.toHaveBeenCalled());
    await goes(live);
    expect(fixture.wait).toHaveBeenCalledWith(65_000);
    expect(send).toHaveBeenCalledWith('org', live);
    fixture.wait.mockClear();
    await goes(live, { atOnce: true });
    expect(send).toHaveBeenCalledWith('org', live);
    // In the sandbox they are only kept.
    await goes({ mode: 'sandbox' });
    expect(send).toHaveBeenCalledOnce();
    expect(fixture.wait).not.toHaveBeenCalled();
  });

  it('don’t go out where there is no way for them', async () => {
    await goes({ mode: 'off', reason: 'live' });
    expect(send).not.toHaveBeenCalled();
    expect(fixture.wait).not.toHaveBeenCalled();
  });

  it('are left to the next round when something goes wrong', async () => {
    fixture.sessionChannel.mockResolvedValue({ mode: 'sandbox' });
    send.mockReset().mockRejectedValue(new Error('Away'));
    sendAfterwards(session, 'Email about a message', send);
    await expect(fixture.after.pop()!()).resolves.toBeUndefined();
    expect(console.error).toHaveBeenCalledWith(
      'Email about a message postponed',
      expect.any(Error),
    );
  });
});

describe('a round for every landlord', () => {
  it('goes on after one of them can’t send, or has trouble', async () => {
    const client = {} as PrismaClient;
    fixture.mailChannel.mockImplementation(async (id: string) => {
      if (id === 'broken') throw new Error('Away');
      return { mode: id === 'off' ? 'off' : 'live', id };
    });
    const sent: string[] = [];
    const send = async (id: string) => {
      if (id === 'fails') throw new Error('Away');
      sent.push(id);
      return { considered: 1, sent: 1, ...(id === 'stops' && { stopped: 'The server is away.' }) };
    };
    const everybody = ['one', 'off', 'broken', 'fails', 'stops', 'two'];
    await forEachLandlord('Messages', everybody, { client, env: { PORT: '4000' } }, send);
    expect(sent).toEqual(['one', 'stops', 'two']);
    expect(vi.mocked(console.error).mock.calls).toEqual([
      ['Messages failed', expect.any(Error)],
      ['Messages failed', expect.any(Error)],
      ['Messages stopped:', 'The server is away.'],
    ]);
    expect(fixture.mailChannel).toHaveBeenCalledWith('one', 'http://localhost:4000', {
      client,
      env: { PORT: '4000' },
    });
  });
});
