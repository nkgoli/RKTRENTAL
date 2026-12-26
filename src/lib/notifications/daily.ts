import type { PrismaClient } from '@prisma/client';
import { runAutopay } from '@/lib/autopay/round';
import { db } from '@/lib/db/client';
import { remindOfDeposits } from '@/lib/deposits/news';
import { enterDueCosts } from '@/lib/expenses/repeats';
import { addDueLateFees } from '@/lib/ledger/automatic-fees';
import { askAboutPayments } from '@/lib/ledger/unanswered';
import { mailChannel } from '@/lib/mail/channel';
import { askAboutAccounts } from '@/lib/payments/accounts';
import { askAboutMethods } from '@/lib/payments/methods';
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

/** In this order: each one goes by what the ones before it have found out. */
const STEPS: readonly [trouble: string, step: () => Promise<unknown>][] = [
  ['Payment accounts could not be checked', () => askAboutAccounts()],
  ['Bank accounts could not be checked', () => askAboutMethods({})],
  // Before the late fees and the emails: nobody is charged for rent that has arrived, or reminded of it.
  ['Payments could not be checked', () => askAboutPayments()],
  // Nobody gets a late fee for rent that is autopay's to pay today.
  ['Autopay failed', async () => isDaytime(new Date()) && runAutopay()],
  // The emails say what is unpaid.
  ['Late fees could not be added', () => addDueLateFees()],
  ['Automatic emails failed', () => sendDueNotices()],
  ['Deposit reminders failed', async () => isDaytime(new Date()) && remindOfDeposits()],
  ['Repeating costs could not be entered', () => enterDueCosts()],
];

let busy = false;
async function round() {
  if (busy) return;
  busy = true;
  for (const [trouble, step] of STEPS)
    try {
      await step();
    } catch (error) {
      console.error(trouble, error);
    }
  busy = false;
}

/** Looks every hour for as long as the server runs: what fails is tried again, and sent only once. */
export function startDailyNotices(): void {
  setTimeout(round, MINUTE).unref();
  setInterval(round, HOUR).unref();
}
