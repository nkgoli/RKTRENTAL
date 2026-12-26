import { setTimeout as wait } from 'node:timers/promises';
import type { PrismaClient } from '@prisma/client';
import { after } from 'next/server';
import type { AuthSession } from '@/lib/auth/session';
import { UNDO_MS } from '@/lib/notifications/run';
import type { MailRun } from './batch';
import { mailChannel, sessionChannel, type OpenChannel } from './channel';

/** When emails about what somebody wrote go out: what is written in one go comes in one. */

/** Older ones are no longer news. */
export const NEWS_MS = 3 * 86_400_000;
/** Somebody who keeps on writing doesn't hold them up any longer. */
const LONGEST_WAIT_MS = 5 * UNDO_MS;

/** More of it may be on its way. */
export function goesOn(written: readonly { createdAt: Date }[], now: Date): boolean {
  const age = (one?: { createdAt: Date }) => (one ? now.getTime() - one.createdAt.getTime() : NaN);
  return age(written.at(-1)) < UNDO_MS && age(written[0]) < LONGEST_WAIT_MS;
}

/** Once whoever wrote has their answer. Whatever goes wrong here, the next round makes up for. */
export function sendAfterwards(
  session: Pick<AuthSession, 'organizationId'>,
  /** "Email about a message" */
  what: string,
  send: (organizationId: string, channel: OpenChannel) => Promise<unknown>,
  { atOnce = false } = {},
): void {
  after(async () => {
    try {
      const channel = await sessionChannel(session);
      if (channel.mode === 'off') return;
      // A little longer than it has to be: the database has a clock of its own.
      if (channel.mode === 'live' && !atOnce) await wait(UNDO_MS + 5_000);
      await send(session.organizationId, channel);
    } catch (error) {
      console.error(`${what} postponed`, error);
    }
  });
}

/** Sends what is due for each of these landlords, as far as they can send emails. */
export async function forEachLandlord(
  /** "Automatic emails" */
  what: string,
  organizationIds: readonly string[],
  { client, env }: { client: PrismaClient; env: Record<string, string | undefined> },
  send: (organizationId: string, channel: OpenChannel) => Promise<MailRun>,
): Promise<void> {
  // Only a sandbox without an address of its own uses this one.
  const here = `http://localhost:${env.PORT || 3000}`;
  for (const organizationId of organizationIds)
    try {
      const channel = await mailChannel(organizationId, here, { client, env });
      if (channel.mode === 'off') continue;
      const { stopped } = await send(organizationId, channel);
      if (stopped) console.error(`${what} stopped:`, stopped);
    } catch (error) {
      // One landlord's trouble is not another's.
      console.error(`${what} failed`, error);
    }
}
