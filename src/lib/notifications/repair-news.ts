import type { AuthSession } from '@/lib/auth/session';
import { sendAfterwards } from '@/lib/mail/news';
import { sendNotices } from './run';
import { noticeSettings } from './settings';

/**
 * Lets a tenant know about their repair's new status once the manager has their answer. Whatever
 * goes wrong here, the next daily run finds the change and sends it.
 */
export const repairChanged = (
  session: Pick<AuthSession, 'organizationId'>,
  requestId: string,
): void =>
  sendAfterwards(session, 'Repair email', async (organizationId, channel) => {
    if ((await noticeSettings(organizationId)).REPAIR_UPDATE)
      await sendNotices(organizationId, channel, { requestId });
  });
