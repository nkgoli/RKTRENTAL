import type { EmailDelivery, PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import type { OpenChannel, Sender } from './channel';
import { testMail } from './messages';
import { nextKey } from './pace';
import { sendMail } from './send';

/** Sends whoever asks an email of their own, to see that they arrive. */
export async function sendTestEmail(
  { organizationId, subjectId, name, email }: Sender,
  channel: OpenChannel,
  { client = db, now = Date.now() }: { client?: PrismaClient; now?: number } = {},
): Promise<EmailDelivery> {
  const eventKey = await nextKey(client, organizationId, `email-test:${subjectId}`, email, now);
  const organization = await client.organization.findUniqueOrThrow({
    where: { id: organizationId },
  });
  return sendMail(
    {
      organizationId,
      eventKey,
      kind: 'TEST',
      recipient: email,
      content: testMail({ name, url: channel.origin, from: organization.name }),
    },
    { client, transport: channel.transport },
  );
}
