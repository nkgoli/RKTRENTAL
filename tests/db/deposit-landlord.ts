import type { Prisma, PrismaClient } from '@prisma/client';
import type { Paid } from '@/lib/deposits/core';
import { sendStatement } from '@/lib/deposits/send';
import { readStatement } from '@/lib/deposits/store';
import { moveOutTenant } from '@/lib/tenants/service';
import { d } from './landlord';
import type { StayLandlord } from './stay-landlord';

/** A stay with a deposit, up to the statement about it. */

export const now = new Date('2027-01-04T15:00:00Z');
export const byCheck: Paid = { with: 'CHECK', checkNumber: '1042', on: '2027-01-04' };

export const depositOn = (
  client: PrismaClient,
  { organizationId }: StayLandlord,
  leaseId: string,
  amount = '1850.00',
  day = '2026-01-01',
) =>
  client.charge.create({
    data: {
      ...{ organizationId, leaseId, kind: 'DEPOSIT', amount, dueDate: d(day) },
      description: `setup:deposit:${leaseId}`,
      createdAt: d(day),
    },
  });

/** The year 2026 with a deposit of $1,850. Everything is paid but December. */
export async function year(
  h: StayLandlord,
  client: PrismaClient,
  over: Partial<Prisma.LeaseUncheckedCreateInput> = {},
) {
  const lease = await h.lives([h.alex], '2026-01-01', {
    deposit: '1850.00',
    term: 'FIXED',
    ...over,
  });
  await depositOn(client, h, lease.id);
  for (let month = 1; month <= 12; month++) {
    const first = `2026-${String(month).padStart(2, '0')}-01`;
    await h.post(d(first));
    if (month < 12) await h.pay(lease.id, month === 1 ? '3700.00' : '1850.00', first);
  }
  return lease;
}

export const leave = (h: StayLandlord, client: PrismaClient, leaseId: string, day = '2026-12-31') =>
  moveOutTenant(h.organizationId, h.alex.id, leaseId, client, now, d(day));

export const drafts = (client: PrismaClient, { organizationId }: StayLandlord) =>
  client.depositReturn.findMany({ where: { organizationId }, orderBy: { createdAt: 'asc' } });

export const read = async (
  client: PrismaClient,
  { organizationId }: StayLandlord,
  leaseId: string,
) => (await readStatement(client, organizationId, leaseId, now))!;

export const send = async (
  h: StayLandlord,
  client: PrismaClient,
  leaseId: string,
  paid: Paid | null = byCheck,
) =>
  sendStatement(
    h.jordan,
    leaseId,
    { seen: (await read(client, h, leaseId)).seen, paid },
    { client, now, storage: h.storage },
  );
