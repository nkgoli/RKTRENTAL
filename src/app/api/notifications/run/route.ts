import { getSession } from '@/lib/auth/server-session';
import { runLeaseArchiveSweep } from '@/lib/esign/archive';
import { sessionChannel } from '@/lib/mail/channel';
import { isDaytime } from '@/lib/notifications/daily';
import { sendNotices, type NoticeRun } from '@/lib/notifications/run';

export const runtime = 'nodejs';

/**
 * Sends the automatic emails that are due and stores signed leases that are still waiting for their
 * PDF. The server does the first by itself every hour; this is for schedulers and impatience. At
 * night, only a sandbox goes through them: there, nobody gets them.
 */
export async function POST() {
  const session = await getSession();
  if (!session) return Response.json({ error: 'Sign in required' }, { status: 401 });
  if (session.role !== 'MANAGER')
    return Response.json({ error: 'Manager access required' }, { status: 403 });
  const { organizationId } = session;
  const channel = await sessionChannel(session);
  const none = { considered: 0, sent: 0 };
  let notices: NoticeRun;
  if (channel.mode === 'off') notices = { ...none, stopped: channel.reason };
  else if (channel.mode === 'live' && !isDaytime(new Date()))
    notices = { ...none, stopped: 'Emails go out between 15:00 and 24:00 UTC.' };
  else notices = await sendNotices(organizationId, channel);
  return Response.json({ ...notices, archives: await runLeaseArchiveSweep(organizationId) });
}
