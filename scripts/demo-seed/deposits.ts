import { createHash } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import type { At } from '../../src/lib/condition/core';
import type { Person } from '../../src/lib/condition/store';
import { isoDay } from '../../src/lib/deposits/core';
import { tellStatement } from '../../src/lib/deposits/news';
import { sendStatement } from '../../src/lib/deposits/send';
import { readStatement, saveDeduction, sayWhere } from '../../src/lib/deposits/store';
import { homeName } from '../../src/lib/homes/plan';
import { mailChannel } from '../../src/lib/mail/channel';
import type { StorageAdapter } from '../../src/lib/storage/types';
import { fillCondition, type SampleCondition } from './condition';
import type { Hue } from './looks';
import type { PlannedLease } from './plan';
import { receiptPdf } from './receipt';

const DAY_MS = 86_400_000;
const after = (day: Date, days: number, time: string) =>
  new Date(day.getTime() + days * DAY_MS + Date.parse(`1970-01-01T${time}Z`));

/** What had to be put right after somebody left, and where. */
const REPAIRS = [
  { what: 'Wine stain in the carpet', cents: 145_00, room: 'Living room' },
  { what: 'Broken blind', cents: 62_50, room: 'Bedroom' },
  { what: 'Drawer front torn off', cents: 88_00, room: 'Kitchen' },
  { what: 'Towel bar pulled out of the wall', cents: 74_00, room: 'Bathroom' },
];
/** How many of them there were at each home, in turn. */
const COUNTS = [2, 0, 1, 3, 1, 0];
const STREETS = [
  '48 Juniper Ln\nRound Rock TX 78664',
  null,
  '1207 Bluff Springs Rd, Apt 14\nAustin TX 78744',
  '310 Pecan St\nPflugerville TX 78660',
];
/** Texas gives thirty days. */
const TIME = 30;

export type SampleDeposit = {
  leaseId: string;
  /** How the home was, filled in before anything is taken off. */
  conditions: SampleCondition[];
  repairs: typeof REPAIRS;
  /** When somebody began to put it together. */
  began: Date;
  sendTo: string | null;
  /** Missing while it is still being put together. */
  sent: { on: Date; checkNumber: string } | null;
};

/** The deposits of the last people to move out. The newest one is still open while there is time. */
export function planDeposits(
  { leases }: { leases: PlannedLease[] },
  now: Date,
  hue: (leaseId: string) => Hue,
): SampleDeposit[] {
  const at = (unitId: string, cycle: number) =>
    leases.find((lease) => lease.unitId === unitId && lease.cycle === cycle);
  const firstOf = (lease: PlannedLease): PlannedLease =>
    lease.renewal ? firstOf(at(lease.unitId, lease.cycle - 1)!) : lease;
  const planned = leases
    .filter(
      ({ status, unitId, cycle, endDate }) =>
        status === 'ENDED' &&
        !at(unitId, cycle + 1)?.renewal &&
        now.getTime() - endDate.getTime() < 2.5 * TIME * DAY_MS &&
        after(endDate, 2, '17:00') < now,
    )
    .sort((a, b) => b.endDate.getTime() - a.endDate.getTime() || (a.id < b.id ? -1 : 1))
    .slice(0, COUNTS.length)
    .map((lease, place) => {
      const { id: leaseId, endDate } = lease;
      const first = firstOf(lease);
      const sent = after(endDate, 12 + (place % 4) * 3, '16:40');
      const open = sent >= now || (!place && after(endDate, TIME, '00:00') > now);
      const report = (of: string, at: At, day: Date): SampleCondition => ({
        ...{ leaseId: of, at, on: after(day, 1, '15:20'), hue: hue(leaseId) },
        confirmed: ['LANDLORD', 'TENANT'],
      });
      return {
        leaseId,
        // Photos of all homes would take long to draw.
        conditions: place
          ? []
          : [report(first.id, 'MOVE_IN', first.startDate), report(leaseId, 'MOVE_OUT', endDate)],
        repairs: Array.from(
          { length: COUNTS[place]! },
          (_, n) => REPAIRS[(place + n) % REPAIRS.length]!,
        ),
        began: after(endDate, 2, '17:00'),
        sendTo: STREETS[place % STREETS.length]!,
        on: open ? null : sent,
      };
    });
  const checks = planned.flatMap(({ on }) => on ?? []).sort((a, b) => a.getTime() - b.getTime());
  return planned.map(({ on, ...rest }) => ({
    ...rest,
    sent: on && { on, checkNumber: String(1042 + 3 * checks.indexOf(on)) },
  }));
}

/** Puts a statement together in the way the app does it, and sends it if its time has come. */
export async function fillDeposit(
  { leaseId, conditions, repairs, began, sendTo, sent }: SampleDeposit,
  manager: Pick<Person, 'organizationId' | 'id' | 'name'> & { email: string },
  { client, storage }: { client: PrismaClient; storage: StorageAdapter },
) {
  const { organizationId } = manager;
  const person: Person = { organizationId, side: 'LANDLORD', id: manager.id, name: manager.name };
  for (const condition of conditions) await fillCondition(condition, manager, { client, storage });
  const rooms = await client.conditionRoom.findMany({
    where: { organizationId, report: { leaseId, at: 'MOVE_OUT' } },
  });
  const { unit, tenants } = await client.lease.findUniqueOrThrow({
    where: { id: leaseId },
    select: {
      unit: { select: { number: true, isImplicit: true, property: true } },
      tenants: {
        select: { tenant: { select: { id: true, name: true } } },
        orderBy: { isPrimary: 'desc' },
      },
    },
  });
  for (const { what, cents, room } of repairs) {
    const roomId = rooms.find(({ name }) => name === room || name === `${room} 1`)?.id ?? null;
    const id = await saveDeduction(
      person,
      leaseId,
      null,
      { what, cents, roomId },
      { client, now: began },
    );
    const home = homeName(unit);
    const bill = await receiptPdf({ from: 'Northstar Repairs', home, what, cents, on: began });
    const storageKey = `org/${organizationId}/deduction/${id}/northstar-repairs.pdf`;
    await storage.put(storageKey, bill, 'application/pdf');
    await client.document.create({
      data: {
        ...{ organizationId, depositDeductionId: id, kind: 'RECEIPT', storageKey },
        ...{ name: 'Northstar Repairs.pdf', mimeType: 'application/pdf', createdAt: began },
        sizeBytes: BigInt(bill.byteLength),
        contentSha256: createHash('sha256').update(bill).digest('hex'),
      },
    });
  }
  if (sendTo) {
    const tenant: Person = { ...tenants[0]!.tenant, organizationId, side: 'TENANT' };
    await sayWhere(tenant, leaseId, sendTo, { client, now: began });
  }
  if (!sent) return;

  const { on: now, checkNumber } = sent;
  const { seen } = (await readStatement(client, organizationId, leaseId, now))!;
  const paid = { with: 'CHECK', checkNumber, on: isoDay(now) } as const;
  const { returnId } = await sendStatement(
    person,
    leaseId,
    { seen, paid },
    { client, now, storage },
  );
  await client.leaseEvent.updateMany({
    where: { organizationId, leaseId, message: { startsWith: 'Deposit statement sent' } },
    data: { createdAt: now },
  });
  // Nobody gets these emails: they are kept like all others of the sandbox.
  const channel = await mailChannel(organizationId, 'http://localhost:3000', {
    client,
    env: { ROCKETRENTAL_SANDBOX: 'true' },
  });
  if (channel.mode !== 'sandbox') throw new Error('The sample emails would have been sent');
  await tellStatement({ organizationId, email: manager.email }, returnId, channel, { client });
  await client.emailDelivery.updateMany({
    where: { organizationId, kind: 'DEPOSIT', eventKey: { startsWith: `deposit:${returnId}:` } },
    data: { sentAt: now, finishedAt: now },
  });
}
