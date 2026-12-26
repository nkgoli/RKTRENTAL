import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import type { Person } from '@/lib/auth/person';
import { membersOf } from '@/lib/messages/core';
import { loadInbox, loadThread } from '@/lib/messages/load';
import { sendMessage, type NewFile, type Outgoing } from '@/lib/messages/store';
import { stayLandlord } from './stay-landlord';

const MINUTE = 60_000;

/** A landlord who writes with the tenants. Alex lives in 101, Dana and Kim share the home after it. */
export async function messageLandlord(client: PrismaClient, now: Date) {
  const landlord = await stayLandlord(client, now);
  const { organizationId, storage, resident, lives, alex } = landlord;
  const dana = await resident('Dana Das');
  const kim = await resident('Kim Lee');
  const own = await lives([alex], '2026-09-01');
  const shared = await lives([dana, kim], '2026-10-01');

  const after = (minutes: number) => new Date(now.getTime() + minutes * MINUTE);
  const members = (...people: Pick<Person, 'id'>[]) => membersOf(people.map(({ id }) => id));
  /** Somebody writes, so many minutes after `now`. */
  const write = (
    from: Person,
    to: Pick<Person, 'id'>[] | Outgoing['to'],
    text: string,
    minutes = 0,
    { files = [], key = randomUUID() }: { files?: NewFile[]; key?: string } = {},
  ) =>
    sendMessage(
      from,
      { to: Array.isArray(to) ? { members: members(...to) } : to, text, files, key },
      { client, storage, now: after(minutes) },
    );
  const inbox = (who: Person, opened: Parameters<typeof loadInbox>[1] = {}, rows?: number) =>
    loadInbox(who, opened, { client, now, rows });
  const thread = (who: Person, ...people: Pick<Person, 'id'>[]) =>
    loadThread(who, members(...people), { client, now });
  /** What stands in it, in the order it was written. */
  const texts = async (who: Person, ...people: Pick<Person, 'id'>[]) =>
    (await thread(who, ...people))?.messages.map(({ text }) => text);
  const { propertyId } = await client.unit.findUniqueOrThrow({ where: { id: own.unitId } });
  return {
    ...landlord,
    ...{ organizationId, propertyId, dana, kim, own, shared },
    ...{ after, members, write, inbox, thread, texts },
  };
}
export type MessageLandlord = Awaited<ReturnType<typeof messageLandlord>>;
