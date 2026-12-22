import type { PrismaClient } from '@prisma/client';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** How often one person can be sent the same thing in a day. */
const MOST = 10;

export class MailPaceError extends Error {}

/**
 * The key to send an email with once more, or an error when that is too often. `about` is what its
 * earlier ones start with. Two presses at once get the same key, and one key is one email. Emails
 * that never left hold nobody up.
 */
export async function nextKey(
  client: Pick<PrismaClient, 'emailDelivery'>,
  organizationId: string,
  about: string,
  recipient: string,
  now: number,
): Promise<string> {
  const tried = await client.emailDelivery.findMany({
    where: {
      organizationId,
      eventKey: { startsWith: about },
      recipient,
      sentAt: { gt: new Date(now - DAY) },
    },
    select: { status: true, sentAt: true },
  });
  const left = tried.filter(({ status }) => status !== 'FAILED');
  if (left.some(({ sentAt }) => now - sentAt.getTime() < MINUTE))
    throw new MailPaceError('Just sent. Try again in a minute.');
  if (left.length >= MOST) throw new MailPaceError(`Sent ${MOST} times today. Try again tomorrow.`);
  return `${about}:${Math.floor(now / MINUTE)}:${tried.length}`;
}
