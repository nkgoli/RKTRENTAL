import type { Prisma, PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { vi } from 'vitest';
import { takeAutopay } from '@/lib/autopay/take';
import { computeBalance, toLedgerCharge, toLedgerPayment } from '@/lib/ledger';
import { MockPaymentsProvider } from '@/lib/providers/mock';
import { createLandlord, d } from './landlord';

/** December and January, in UTC. */
export const at = (time: string) => new Date(`${time < '06' ? 2027 : 2026}-${time}:00.000Z`);
export const RENT = 185_000;
/** They agreed to it in December. January's rent is due on the first. */
export const agreed = at('12-10T18:00');
export const due = at('01-01T10:00');

export async function autopayLandlord(client: PrismaClient) {
  const h = await createLandlord(client, at('12-01T15:00'));
  const { organizationId } = h;
  const provider = new MockPaymentsProvider();
  const charge = vi.spyOn(provider, 'charge');
  /** A lease from December on, with that month's rent paid. */
  const lease = async (data: Parameters<typeof h.lease>[0] = {}) => {
    const row = await h.lease({
      startDate: d('2026-12-01'),
      endDate: d('2027-11-30'),
      ...data,
    });
    await h.post();
    if (await client.charge.count({ where: { leaseId: row.id } }))
      await h.pay(row.id, '1850.00', '2026-12-01');
    return row;
  };
  const method = async (tenantId: string, type = 'card', token = `pm_${randomUUID()}`) =>
    (
      await client.paymentMethod.create({
        data: { organizationId, tenantId, provider: 'mock', providerToken: token, type },
      })
    ).id;
  const autopay = async (
    { unitId, tenantId }: { unitId: string; tenantId: string },
    {
      type,
      token,
      ...data
    }: Partial<Prisma.AutopayUncheckedCreateInput> & { type?: string; token?: string } = {},
  ) =>
    (
      await client.autopay.create({
        data: {
          organizationId,
          tenantId,
          unitId,
          upTo: '1850.00',
          since: agreed,
          agreedAt: agreed,
          ...data,
          paymentMethodId: await method(tenantId, type, token),
        },
      })
    ).id;
  const round = (now = due) => takeAutopay(organizationId, { client, now, provider });
  /** What was paid since December, and how it ended. */
  const paid = async (leaseId: string) =>
    (
      await client.payment.findMany({
        where: { leaseId, autopayRunId: { not: null } },
        orderBy: [{ createdAt: 'asc' }, { amount: 'asc' }],
      })
    ).map(({ amount, status }) => [Number(amount) * 100, status]);
  const runs = async (leaseId: string) =>
    (await client.autopayRun.findMany({ where: { leaseId }, orderBy: { dueDate: 'asc' } })).map(
      ({ dueDate, status }) => [dueDate.toISOString().slice(0, 10), status],
    );
  const open = async (leaseId: string) => {
    const [charges, payments] = await Promise.all([
      client.charge.findMany({ where: { leaseId } }),
      client.payment.findMany({ where: { leaseId } }),
    ]);
    return computeBalance(charges.map(toLedgerCharge), payments.map(toLedgerPayment))
      .outstandingCents;
  };
  const said = async (leaseId: string) =>
    (
      await client.leaseEvent.findMany({ where: { leaseId, message: { startsWith: 'Autopay' } } })
    ).map(({ message }) => message);
  return { ...h, provider, charge, lease, method, autopay, round, paid, runs, open, said };
}
