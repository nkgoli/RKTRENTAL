'use server';

import { revalidatePath } from 'next/cache';
import { requireManagerRole } from '@/lib/auth/access';
import { sessionChannel } from '@/lib/mail/channel';
import { NOTICE_KINDS, type NoticeKind } from '@/lib/notifications/kinds';
import { sendNotices } from '@/lib/notifications/run';
import { setNotice } from '@/lib/notifications/settings';

/** Turns one of the automatic emails on or off for everybody. Answers with what stands in the way. */
export async function setNoticeAction(
  kind: NoticeKind,
  on: boolean,
): Promise<{ problem?: string }> {
  const session = await requireManagerRole();
  if (!NOTICE_KINDS.includes(kind) || typeof on !== 'boolean') return { problem: 'Unknown email.' };
  const channel = await sessionChannel(session);
  if (on && channel.mode === 'off') return { problem: channel.reason };
  await setNotice(session, kind, on);
  // A sandbox shows right away what would go out. Real ones leave with the next hourly round.
  if (on && channel.mode === 'sandbox') await sendNotices(session.organizationId, channel);
  revalidatePath('/notifications/automatic');
  return {};
}
