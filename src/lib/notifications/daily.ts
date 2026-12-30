import type { PrismaClient } from '@prisma/client';
import { runAutopay } from '@/lib/autopay/round';
import { db } from '@/lib/db/client';
import { remindOfDeposits } from '@/lib/deposits/news';
import { enterDueCosts } from '@/lib/expenses/repeats';
import { enterDueIncome } from '@/lib/income/repeats';
import { addDueLateFees } from '@/lib/ledger/automatic-fees';
import { askAboutPayments } from '@/lib/ledger/unanswered';
import { beginRentChanges } from '@/lib/leases/steps';
import { forEachLandlord } from '@/lib/mail/news';
import { sendLeftRepairMails } from '@/lib/maintenance/news';
import { sendLeftMessageMails } from '@/lib/messages/news';
import { askAboutAccounts } from '@/lib/payments/accounts';
import { askAboutMethods } from '@/lib/payments/methods';
import { sendLeftRuleMails } from '@/lib/rules/news';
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
  await forEachLandlord(
    'Automatic emails',
    await organizationsWithNotices(client),
    { client, env },
    (organizationId, channel) => sendNotices(organizationId, channel, { client, now }),
  );
}

/** In this order: each one goes by what the ones before it have found out. */
const STEPS: readonly [trouble: string, step: () => Promise<unknown>][] = [
  ['Another rent could not begin', () => beginRentChanges()],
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
  ['Emails about repairs failed', async () => isDaytime(new Date()) && sendLeftRepairMails()],
  ['Emails about messages failed', async () => isDaytime(new Date()) && sendLeftMessageMails()],
  ['Emails about house rules failed', async () => isDaytime(new Date()) && sendLeftRuleMails()],
  ['Repeating costs could not be entered', () => enterDueCosts()],
  ['Repeating income could not be entered', () => enterDueIncome()],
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
