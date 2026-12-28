import type { PrismaClient } from '@prisma/client';
import type { AuthSession } from '@/lib/auth/session';
import { db } from '@/lib/db/client';
import type { Channel } from './reminder-content';

type Person = Pick<AuthSession, 'organizationId' | 'subjectId'>;

/** Whether somebody gets the emails that go out by themselves, those about rent included. */
export async function emailNotices(
  { organizationId, subjectId }: Person,
  client: PrismaClient = db,
): Promise<boolean> {
  const user = await client.user.findFirst({
    where: { id: subjectId, organizationId },
    select: {
      emailNotificationsEnabled: true,
      tenant: { select: { emailRemindersEnabled: true } },
    },
  });
  return (user?.emailNotificationsEnabled ?? true) && (user?.tenant?.emailRemindersEnabled ?? true);
}

/** Turns them on or off. For a tenant, the payment reminders sent to them by email go with them. */
export async function setEmailNotices(
  { organizationId, subjectId }: Person,
  on: boolean,
  client: PrismaClient = db,
): Promise<void> {
  await client.$transaction([
    // Any other change of a login ends its sessions: this one leaves `updatedAt` as it is.
    client.$executeRaw`UPDATE "User" SET "emailNotificationsEnabled" = ${on}
      WHERE "id" = ${subjectId} AND "organizationId" = ${organizationId}`,
    client.tenant.updateMany({
      where: { userId: subjectId, organizationId },
      data: { emailRemindersEnabled: on },
    }),
  ]);
}

/**
 * Whether a tenant is reminded of rent this way, as their landlord sets it. Emails they turned off
 * themselves stay off all the same. False when there is no such tenant.
 */
export async function setReminders(
  organizationId: string,
  tenantId: string,
  channel: Channel,
  on: boolean,
  client: PrismaClient = db,
): Promise<boolean> {
  const { count } = await client.tenant.updateMany({
    where: { id: tenantId, organizationId },
    data: channel === 'SMS' ? { smsRemindersEnabled: on } : { emailRemindersEnabled: on },
  });
  return count > 0;
}
