import type { PrismaClient } from '@prisma/client';
import { mailChannel } from '../../src/lib/mail/channel';

/** For the emails of the samples: nobody gets them, they are kept like all others of a sandbox. */
export async function keptChannel(organizationId: string, client: PrismaClient) {
  const channel = await mailChannel(organizationId, 'http://localhost:3000', {
    client,
    env: { ROCKETRENTAL_SANDBOX: 'true' },
  });
  if (channel.mode !== 'sandbox') throw new Error('The sample emails would have been sent');
  return channel;
}
