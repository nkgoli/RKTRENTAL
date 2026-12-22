import type { PrismaClient } from '@prisma/client';
import type { AuthSession } from '@/lib/auth/session';
import { db } from '@/lib/db/client';

type Person = Pick<AuthSession, 'organizationId' | 'subjectId'>;

/** Whether somebody gets the emails that go out by themselves. */
export async function emailNotices(
  { organizationId, subjectId }: Person,
  client: PrismaClient = db,
): Promise<boolean> {
  const user = await client.user.findFirst({
    where: { id: subjectId, organizationId },
    select: { emailNotificationsEnabled: true },
  });
  return user?.emailNotificationsEnabled ?? true;
}

/** Turns them on or off for a tenant, and the payment reminders a manager sends by email as well. */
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
