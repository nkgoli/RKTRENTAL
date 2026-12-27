import type { PrismaClient } from '@prisma/client';
import type { AuthSession } from '@/lib/auth/session';
import {
  readSigningAgreement,
  SIGNATURE_CONSENT_VERSION,
  submitLeaseSignature,
} from '@/lib/esign/service';

/** Signs in as somebody, and signs a lease that was sent to them. */
export const signing = (client: PrismaClient, organizationId: string) => ({
  session: async (one: { id: string }, tenantId?: string): Promise<AuthSession> => {
    const { updatedAt, id, email, name, role } = await client.user.findUniqueOrThrow({
      where: { id: one.id },
    });
    const issuedAt = Math.floor(Date.now() / 1000);
    return {
      ...{ organizationId, subjectId: id, email, name, role, tenantId },
      ...{ authVersion: updatedAt.getTime(), issuedAt, expiresAt: issuedAt + 3600 },
    };
  },
  sign: async (leaseId: string, who: AuthSession) => {
    const agreement = await readSigningAgreement(who, leaseId, client);
    await submitLeaseSignature(
      who,
      leaseId,
      {
        ...{ agreementId: agreement.id, snapshotHash: agreement.snapshotHash! },
        ...{ fullName: who.name, email: who.email, phone: '+1 (415) 555-0123' },
        ...{ consent: true, consentVersion: SIGNATURE_CONSENT_VERSION },
      },
      client,
    );
  },
});
