import { randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import sharp from 'sharp';
import type { Person } from '@/lib/auth/person';
import type { At } from '@/lib/condition/core';
import { startReport } from '@/lib/condition/store';
import { createLandlord, d } from './landlord';
import { memory } from './listing-landlord';

const DAY_MS = 86_400_000;

/** A photo as a phone sends it: on its side, with where it was taken. */
export const phonePhoto = (width = 400, height = 300) =>
  sharp({ create: { width, height, channels: 3, background: '#88aadd' } })
    .withExif({ IFD0: { Copyright: 'somebody' } })
    .withMetadata({ orientation: 6 })
    .jpeg()
    .toBuffer();

/** A landlord whose tenants move in, renew and leave. Everybody has a login. */
export async function stayLandlord(client: PrismaClient, now: Date) {
  const landlord = await createLandlord(client, now);
  const { organizationId } = landlord;
  await client.organization.update({
    where: { id: organizationId },
    data: { name: 'Harbor Homes' },
  });
  const storage = memory();

  const user = (
    name: string,
    role: 'MANAGER' | 'TENANT',
    data: Partial<Prisma.UserUncheckedCreateInput> = {},
  ) =>
    client.user.create({
      data: {
        organizationId,
        name,
        role,
        email: `${name.toLowerCase().replace(/\W+/g, '.')}-${randomUUID()}@example.test`,
        passwordHash: 'scrypt$hash',
        ...data,
      },
    });
  type Known = Person & { email: string };
  const manager = async (
    name: string,
    data: Partial<Prisma.UserUncheckedCreateInput> = {},
  ): Promise<Known> => {
    const { id, email } = await user(name, 'MANAGER', data);
    return { organizationId, side: 'LANDLORD', id, name, email };
  };
  const resident = async (
    name: string,
    data: Partial<Prisma.UserUncheckedCreateInput> = {},
  ): Promise<Known> => {
    const { id: userId, email } = await user(name, 'TENANT', data);
    const { id } = await client.tenant.create({ data: { organizationId, name, email, userId } });
    return { organizationId, side: 'TENANT', id, name, email };
  };

  /** A year in a home, from this day on; a home of its own if none is named. */
  const lives = async (
    who: Pick<Person, 'id'>[],
    starts: string,
    over: Partial<Prisma.LeaseUncheckedCreateInput> = {},
  ) => {
    const startDate = d(starts);
    const next = new Date(startDate);
    next.setUTCFullYear(next.getUTCFullYear() + 1);
    const [first, ...others] = who;
    const lease = await landlord.lease({
      tenantId: first.id,
      startDate,
      endDate: new Date(next.getTime() - DAY_MS),
      ...over,
    });
    for (const { id: tenantId } of others)
      await client.leaseTenant.create({ data: { organizationId, leaseId: lease.id, tenantId } });
    return lease;
  };

  const start = (person: Person, leaseId: string, at: At = 'MOVE_IN', when = now) =>
    startReport(person, leaseId, at, { client, now: when });
  const rooms = (reportId: string) =>
    client.conditionRoom.findMany({
      where: { reportId },
      orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
    });
  /** The id of one of the rooms. */
  const room = async (reportId: string, name: string) =>
    (await rooms(reportId)).find((found) => found.name === name)!.id;
  const version = async (reportId: string) =>
    (await client.conditionReport.findUniqueOrThrow({ where: { id: reportId } })).version;

  return {
    ...landlord,
    ...{ storage, user, manager, resident, lives, start, rooms, room, version },
    jordan: await manager('Jordan Mills'),
    alex: await resident('Alex Rivera'),
  };
}
export type StayLandlord = Awaited<ReturnType<typeof stayLandlord>>;
