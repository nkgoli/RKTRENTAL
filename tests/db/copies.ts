import type { PrismaClient } from '@prisma/client';

/**
 * A copy of a lease goes out to these tenants, for the home it has now, and everyone signs it, or nobody
 * has yet. What it answers tells how the lease and that copy stand by then.
 */
export const copies =
  (client: PrismaClient, organizationId: string) =>
  async (leaseId: string, tenantIds: string[], isSigned = true) => {
    const parties = [];
    for (const tenantId of tenantIds) {
      const { name, userId } = await client.tenant.findUniqueOrThrow({ where: { id: tenantId } });
      const email = `${tenantId}@example.test`;
      const user =
        userId ??
        (await client.user.create({ data: { organizationId, role: 'TENANT', name, email } })).id;
      await client.tenant.update({ where: { id: tenantId }, data: { userId: user, email } });
      parties.push({
        ...{ role: 'TENANT', tenantId, userId: user },
        ...{ expectedName: name, expectedEmail: email },
      });
    }
    const { unitId } = await client.lease.findUniqueOrThrow({ where: { id: leaseId } });
    const version = 1 + (await client.leaseAgreement.count({ where: { leaseId } }));
    const { id } = await client.leaseAgreement.create({
      data: {
        ...{ organizationId, leaseId, version, snapshotHash: 'a'.repeat(64) },
        ...{ snapshot: { parties, unit: { id: unitId } }, parties: { create: parties } },
      },
    });
    const signedAt = new Date('2026-11-20T15:00:00.000Z');
    if (isSigned)
      for (const { userId, expectedName, expectedEmail } of parties)
        await client.leaseAgreementParty.updateMany({
          where: { agreementId: id, userId },
          data: {
            ...{ signedAt, fullName: expectedName, email: expectedEmail },
            ...{ phone: '(512) 555-0100', consent: true, consentVersion: '1' },
            ...{ authenticatedSubjectId: userId, authenticatedEmail: expectedEmail },
            ...{ authenticationVersion: 1, sessionIssuedAt: 1 },
          },
        });
    await client.lease.update({
      where: { id: leaseId },
      data: isSigned ? { eSignStatus: 'SIGNED', signedAt } : { eSignStatus: 'SENT' },
    });
    return async () => {
      const { eSignStatus } = await client.lease.findUniqueOrThrow({ where: { id: leaseId } });
      const { supersededAt } = await client.leaseAgreement.findUniqueOrThrow({ where: { id } });
      return [eSignStatus, supersededAt ? 'superseded' : 'stands'];
    };
  };
