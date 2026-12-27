import { getSession } from '@/lib/auth/server-session';
import { sendAutopayMails } from '@/lib/autopay/mail';
import { takeAutopay } from '@/lib/autopay/take';
import { remindOfDeposits } from '@/lib/deposits/news';
import { runLeaseArchiveSweep } from '@/lib/esign/archive';
import { addLateFees } from '@/lib/ledger/automatic-fees';
import { askAboutPayments } from '@/lib/ledger/unanswered';
import { beginRentChanges } from '@/lib/leases/steps';
import type { MailRun } from '@/lib/mail/batch';
import { sessionChannel } from '@/lib/mail/channel';
import { sendRepairMails } from '@/lib/maintenance/news';
import { sendMessageMails } from '@/lib/messages/news';
import { isDaytime } from '@/lib/notifications/daily';
import { sendNotices } from '@/lib/notifications/run';
import { askAboutAccounts } from '@/lib/payments/accounts';
import { askAboutMethods } from '@/lib/payments/methods';

export const runtime = 'nodejs';

/**
 * Lets another rent begin whose day has come, asks how payment accounts, methods and payments stand that
 * wait for an answer, takes the rent that is autopay's to pay, adds the late fees and sends the automatic
 * emails that are due, and stores signed leases that are still waiting for their PDF. The server does all
 * but the last by itself every hour; this is for schedulers and impatience. At night, only a sandbox goes
 * through the emails: there, nobody gets them.
 */
export async function POST() {
  const session = await getSession();
  if (!session) return Response.json({ error: 'Sign in required' }, { status: 401 });
  if (session.role !== 'MANAGER')
    return Response.json({ error: 'Manager access required' }, { status: 403 });
  const { organizationId } = session;
  await beginRentChanges({ organizationId });
  // In this order: late fees are for what is unpaid, and so are the emails.
  await askAboutAccounts({ organizationId });
  await askAboutMethods({ organizationId });
  const payments = await askAboutPayments({ organizationId });
  const autopay = await takeAutopay(organizationId);
  const lateFees = await addLateFees(organizationId);
  const channel = await sessionChannel(session);
  const none = { considered: 0, sent: 0 };
  let notices: MailRun;
  if (channel.mode === 'off') notices = { ...none, stopped: channel.reason };
  else if (channel.mode === 'live' && !isDaytime(new Date()))
    notices = { ...none, stopped: 'Emails go out between 15:00 and 24:00 UTC.' };
  else {
    notices = none;
    for (const send of [
      () => sendAutopayMails(organizationId, channel),
      () => sendNotices(organizationId, channel),
      () => remindOfDeposits({ organizationId }),
      () => sendRepairMails(organizationId, channel),
      () => sendMessageMails(organizationId, channel),
    ]) {
      const { considered, sent, stopped } = await send();
      notices = { considered: notices.considered + considered, sent: notices.sent + sent };
      if (!stopped) continue;
      // The others would fail as well.
      notices.stopped = stopped;
      break;
    }
  }
  const archives = await runLeaseArchiveSweep(organizationId);
  return Response.json({ ...notices, payments, autopay, lateFees, archives });
}
