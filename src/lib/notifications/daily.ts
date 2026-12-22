import type { PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { mailChannel } from '@/lib/mail/channel';
import { sendNotices } from './run';
import { organizationsWithNotices } from './settings';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** From here until midnight UTC, it is daytime in every state, and the same date as in UTC. */
const FIRST_HOUR = 15;
export const isDaytime = (now: Date) => now.getUTCHours() >= FIRST_HOUR;

/** One round: every organization's emails that are due today and have not gone out. */
export async function sendDueNotices({
  client = db,
  env = process.env,
  now = new Date(),
}: { client?: PrismaClient; env?: Record<string, string | undefined>; now?: Date } = {}) {
  if (!isDaytime(now)) return;
  for (const organizationId of await organizationsWithNotices(client)) {
    try {
      // Only a sandbox without an address of its own uses this one.
      const here = `http://localhost:${env.PORT || 3000}`;
      const channel = await mailChannel(organizationId, here, { client, env });
      if (channel.mode === 'off') continue;
      const { stopped } = await sendNotices(organizationId, channel, { client, now });
      if (stopped) console.error('Automatic emails stopped:', stopped);
    } catch (error) {
      // One organization's trouble is not another's.
      console.error('Automatic emails failed', error);
    }
  }
}

let busy = false;
async function round() {
  if (busy) return;
  busy = true;
  try {
    await sendDueNotices();
  } catch (error) {
    console.error('Automatic emails failed', error);
  } finally {
    busy = false;
  }
}

/** Looks every hour for as long as the server runs: what fails is tried again, and never twice. */
export function startDailyNotices(): void {
  setTimeout(round, MINUTE).unref();
  setInterval(round, HOUR).unref();
}
