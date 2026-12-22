import { setTimeout as wait } from 'node:timers/promises';
import { after } from 'next/server';
import type { AuthSession } from '@/lib/auth/session';
import { sessionChannel } from '@/lib/mail/channel';
import { sendNotices, UNDO_MS } from './run';
import { noticeSettings } from './settings';

/**
 * Lets a tenant know about their repair's new status once the manager has their answer. Whatever
 * goes wrong here, the next daily run finds the change and sends it.
 */
export function repairChanged(
  session: Pick<AuthSession, 'organizationId'>,
  requestId: string,
): void {
  after(async () => {
    const { organizationId } = session;
    try {
      if (!(await noticeSettings(organizationId)).REPAIR_UPDATE) return;
      const channel = await sessionChannel(session);
      if (channel.mode === 'off') return;
      // A little longer than it has to be: the database has a clock of its own.
      if (channel.mode === 'live') await wait(UNDO_MS + 5_000);
      await sendNotices(organizationId, channel, { requestId });
    } catch (error) {
      console.error('Repair email postponed', error);
    }
  });
}
