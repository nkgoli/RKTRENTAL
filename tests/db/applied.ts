import { randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import { chooseApplicant } from '@/lib/leasing/applicants';
import { recordReport } from '@/lib/screening/review';
import { createHome } from './home';

/** A home at $1,500 a month, and people who want it. */
export async function applied(
  client: PrismaClient,
  now: Date,
  home?: Parameters<typeof createHome>[1],
) {
  const h = await createHome(client, home);
  const { organizationId } = h;
  const actor = { role: 'MANAGER', organizationId, subjectId: 'manager' } as const;
  const apply = async (data: Partial<Prisma.ApplicationUncheckedCreateInput> = {}) =>
    (
      await client.application.create({
        data: {
          organizationId,
          unitId: h.unit.id,
          applicantName: 'Elena Vargas',
          applicantEmail: `elena-${randomUUID()}@example.test`,
          appliedAt: new Date('2026-12-20T10:00:00.000Z'),
          ...data,
        },
      })
    ).id;
  const report = (id: string, facts: Partial<Parameters<typeof recordReport>[2]> = {}, at = now) =>
    recordReport(
      actor,
      id,
      { income: null, credit: 742, background: null, evictions: null, agreed: true, ...facts },
      { client, now: at },
    );
  return {
    ...h,
    actor,
    apply,
    report,
    choose: (id: string, chosen = true) => chooseApplicant(actor, id, chosen, { client, now }),
    see: (id: string) =>
      client.application.findUniqueOrThrow({
        where: { id },
        include: { consents: true, reports: { orderBy: { createdAt: 'desc' } } },
      }),
  };
}
