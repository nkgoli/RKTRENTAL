import type { PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { mailChannel } from '@/lib/mail/channel';
import type { PaymentsProvider } from '@/lib/providers/types';
import { sendAutopayMails } from './mail';
import { takeAutopay } from './take';

/** One round for every landlord with autopay: takes what is due, and tells the tenants. */
export async function runAutopay({
  client = db,
  env = process.env,
  now = new Date(),
  provider,
}: {
  client?: PrismaClient;
  env?: Record<string, string | undefined>;
  now?: Date;
  provider?: PaymentsProvider;
} = {}): Promise<void> {
  const landlords = await client.autopay.findMany({
    distinct: ['organizationId'],
    select: { organizationId: true },
    orderBy: { organizationId: 'asc' },
  });
  for (const { organizationId } of landlords)
    try {
      await takeAutopay(organizationId, { client, now, provider });
      // Only a sandbox without an address of its own uses this one.
      const here = `http://localhost:${env.PORT || 3000}`;
      const channel = await mailChannel(organizationId, here, { client, env });
      if (channel.mode === 'off') continue;
      const { stopped } = await sendAutopayMails(organizationId, channel, { client, now });
      if (stopped) console.error('Autopay emails stopped:', stopped);
    } catch (error) {
      // One landlord's trouble is not another's.
      console.error('Autopay failed', error);
    }
}
