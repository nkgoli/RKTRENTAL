import type { PrismaClient } from '@prisma/client';
import { runAutopay } from '@/lib/autopay/round';
import { db } from '@/lib/db/client';
import { addDueLateFees } from '@/lib/ledger/automatic-fees';
import { askAboutPayments } from '@/lib/ledger/unanswered';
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
    // First, so that nobody is charged a fee for rent that has arrived, or reminded of it.
    await askAboutPayments();
  } catch (error) {
    console.error('Bank payments could not be checked', error);
  }
  try {
    // Before the late fees: nobody gets one for rent that is autopay's to pay today.
    if (isDaytime(new Date())) await runAutopay();
  } catch (error) {
    console.error('Autopay failed', error);
  }
  try {
    // Before the emails, which say what is unpaid.
    await addDueLateFees();
  } catch (error) {
    console.error('Late fees could not be added', error);
  }
  try {
    await sendDueNotices();
  } catch (error) {
    console.error('Automatic emails failed', error);
  } finally {
    busy = false;
  }
}

/** Looks every hour for as long as the server runs: what fails is tried again, and sent only once. */
export function startDailyNotices(): void {
  setTimeout(round, MINUTE).unref();
  setInterval(round, HOUR).unref();
}
