import type { ApplicationStatus, Prisma } from '@prisma/client';

/** Which status speaks for a household: the furthest-along application wins. */
export const GROUP_STATUS_RANK: ApplicationStatus[] = [
  'APPROVED', 'REVIEW', 'SCREENING', 'SUBMITTED', 'DECLINED', 'WITHDRAWN',
];

export function groupStatus(statuses: ApplicationStatus[]): ApplicationStatus {
  return GROUP_STATUS_RANK.find((status) => statuses.includes(status)) ?? 'SUBMITTED';
}

type GroupClient = Pick<Prisma.TransactionClient, 'application' | 'applicationGroup'>;

/** Recomputes an application's household status after one of its applications changed. */
export async function syncApplicationGroupStatus(client: GroupClient, applicationId: string) {
  const application = await client.application.findUnique({
    where: { id: applicationId }, select: { applicationGroupId: true, organizationId: true },
  });
  if (application?.applicationGroupId)
    await syncGroupStatus(client, application.organizationId, application.applicationGroupId);
}

/** The same for a household one of its applications was in. Without any it goes. */
export async function syncGroupStatus(client: GroupClient, organizationId: string, id: string) {
  const members = await client.application.findMany({
    where: { applicationGroupId: id, organizationId },
    select: { status: true },
  });
  if (!members.length) await client.applicationGroup.deleteMany({ where: { id, organizationId } });
  else
    await client.applicationGroup.updateMany({
      where: { id, organizationId },
      data: { status: groupStatus(members.map((member) => member.status)) },
    });
}
