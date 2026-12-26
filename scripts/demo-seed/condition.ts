import type { PrismaClient } from '@prisma/client';
import type { Person, Side } from '../../src/lib/auth/person';
import type { At } from '../../src/lib/condition/core';
import { addNote, addPhoto, confirmReport, startReport } from '../../src/lib/condition/store';
import type { StorageAdapter } from '../../src/lib/storage/types';
import { picturePng, type SceneName } from './image';
import type { Hue } from './looks';
import type { PlannedLease } from './plan';

const DAY_MS = 86_400_000;

/** What people saw in each room, and who wrote it down. Rooms that aren't named here stay empty. */
const SEEN: { room: string; scene?: SceneName; by: Side; notes?: Partial<Record<At, string>> }[] = [
  { room: 'Entry', scene: 'entry', by: 'LANDLORD' },
  {
    room: 'Living room',
    scene: 'living',
    by: 'TENANT',
    notes: { MOVE_OUT: 'Filled the nail holes over the sofa' },
  },
  {
    room: 'Kitchen',
    scene: 'kitchen',
    by: 'TENANT',
    notes: {
      MOVE_IN: 'Small chip in the counter beside the sink',
      MOVE_OUT: 'Cleaned the oven and the fridge',
    },
  },
  { room: 'Bedroom', scene: 'bedroom', by: 'LANDLORD' },
  { room: 'Bathroom', by: 'LANDLORD', notes: { MOVE_IN: 'New caulk around the tub' } },
  {
    room: 'Keys and meters',
    by: 'LANDLORD',
    notes: {
      MOVE_IN: '2 door keys, 1 mailbox key. Electric meter 40,218.',
      MOVE_OUT: '2 door keys back. Electric meter 47,905.',
    },
  },
];

export type SampleCondition = {
  leaseId: string;
  at: At;
  /** When they went through the rooms. */
  on: Date;
  confirmed: Side[];
  hue: Hue;
};

/** Fills a condition report in the way the app does it, with drawn photos. */
export async function fillCondition(
  { leaseId, at, on: now, confirmed, hue }: SampleCondition,
  manager: Pick<Person, 'organizationId' | 'id' | 'name'>,
  { client, storage }: { client: PrismaClient; storage: StorageAdapter },
) {
  const { organizationId } = manager;
  const { tenant } = await client.leaseTenant.findFirstOrThrow({
    where: { organizationId, leaseId },
    orderBy: { isPrimary: 'desc' },
    select: { tenant: { select: { id: true, name: true } } },
  });
  const people: Record<Side, Person> = {
    LANDLORD: { ...manager, side: 'LANDLORD' },
    TENANT: { ...tenant, organizationId, side: 'TENANT' },
  };
  const options = { client, storage, now };
  const reportId = await startReport(people.LANDLORD, leaseId, at, options);
  const rooms = await client.conditionRoom.findMany({ where: { reportId } });
  for (const { room, scene, by, notes } of SEEN) {
    const found = rooms.find(({ name }) => name === room || name === `${room} 1`);
    if (!found) continue;
    if (scene) await addPhoto(people[by], found.id, picturePng(scene, hue), options);
    const note = notes?.[at];
    if (note) await addNote(people[by], found.id, note, options);
  }
  for (const side of confirmed) {
    const { version } = await client.conditionReport.findUniqueOrThrow({ where: { id: reportId } });
    await confirmReport(people[side], reportId, version, options);
  }
}

/** Reports of the last people to move in, and of the next to leave: one of each that still waits. */
export function planConditions(
  { leases, leaving }: { leases: PlannedLease[]; leaving: ReadonlySet<string> },
  now: Date,
  hue: (leaseId: string) => Hue,
): SampleCondition[] {
  const after = (day: Date, days: number, time: string) =>
    new Date(day.getTime() + days * DAY_MS + Date.parse(`1970-01-01T${time}Z`));
  const active = leases.filter(({ status, startDate }) => status === 'ACTIVE' && startDate <= now);
  const both: Side[] = ['LANDLORD', 'TENANT'];
  const movedIn = active
    .filter(({ renewal, startDate }) => !renewal && after(startDate, 1, '18:00') < now)
    .sort((a, b) => b.startDate.getTime() - a.startDate.getTime())
    .slice(0, 6)
    .map(({ id: leaseId, startDate }, place) => ({
      leaseId,
      at: 'MOVE_IN' as const,
      on: after(startDate, 1, '15:20:00'),
      confirmed: place ? both : both.slice(0, 1),
      hue: hue(leaseId),
    }));
  const next = active
    .filter(({ id, endDate }) => leaving.has(id) && endDate.getTime() - now.getTime() < 14 * DAY_MS)
    .sort((a, b) => a.endDate.getTime() - b.endDate.getTime())
    .slice(0, 1)
    .map(({ id: leaseId }) => ({
      leaseId,
      at: 'MOVE_OUT' as const,
      on: new Date(now.getTime() - DAY_MS),
      confirmed: both.slice(1),
      hue: hue(leaseId),
    }));
  return [...movedIn, ...next];
}
