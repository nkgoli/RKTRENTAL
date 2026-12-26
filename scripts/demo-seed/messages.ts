import type { PrismaClient } from '@prisma/client';
import type { Person } from '../../src/lib/auth/person';
import { membersOf } from '../../src/lib/messages/core';
import { markSeen, sendMessage } from '../../src/lib/messages/store';
import type { StorageAdapter } from '../../src/lib/storage/types';
import { picturePng, type SceneName } from './image';
import type { Hue } from './looks';
import { propertyId, type PlannedLease, type PlannedUnit } from './plan';

const DAY_MS = 86_400_000;

export type SampleMessage = {
  /** One tenant, or every home of a building. */
  to: { tenant: string } | { building: string };
  /** From the tenant, or else from whoever manages the home. */
  asks?: boolean;
  text: string;
  at: Date;
  photo?: { name: string; scene: SceneName; hue: Hue };
  /** Whether it has been read. Of a building, the tenants who have. */
  seen?: boolean | readonly string[];
};

/** Sends them in the way the app does it, the oldest first. */
export async function fillMessages(
  messages: readonly SampleMessage[],
  manager: Pick<Person, 'organizationId' | 'id' | 'name'>,
  { client, storage }: { client: PrismaClient; storage: StorageAdapter },
) {
  const { organizationId } = manager;
  const landlord: Person = { ...manager, side: 'LANDLORD' };
  const resident = async (id: string): Promise<Person> => {
    const { name } = await client.tenant.findUniqueOrThrow({
      where: { id },
      select: { name: true },
    });
    return { organizationId, side: 'TENANT', id, name };
  };
  const inOrder = [...messages].sort((a, b) => a.at.getTime() - b.at.getTime());
  for (const [index, { to, asks, text, at, photo, seen }] of inOrder.entries()) {
    const tenant = 'tenant' in to ? await resident(to.tenant) : null;
    const { places } = await sendMessage(
      asks && tenant ? tenant : landlord,
      {
        to: 'building' in to ? to : { members: membersOf([to.tenant]) },
        text,
        files: photo
          ? [{ name: photo.name, type: 'image/png', body: picturePng(photo.scene, photo.hue) }]
          : [],
        key: `sample-message-${String(index).padStart(4, '0')}`,
      },
      { client, storage, now: at },
    );
    for (const { conversationId, members } of places) {
      const by = Array.isArray(seen) ? seen.includes(members) : seen;
      if (!by) continue;
      const { count } = await client.conversation.findUniqueOrThrow({
        where: { id: conversationId },
        select: { count: true },
      });
      await markSeen(asks ? landlord : await resident(members), members, count, client);
    }
  }
}

type Plan = {
  units: PlannedUnit[];
  leases: PlannedLease[];
  leaving: ReadonlySet<string>;
  offers: { leaseId: string; agreed: boolean }[];
};

/** What the people of the large sample wrote lately, and which of them have a login for it. */
export function planMessages({ units, leases, leaving, offers }: Plan, now: Date) {
  const ago = (days: number, time: string) =>
    new Date(
      Math.floor(now.getTime() / DAY_MS) * DAY_MS -
        days * DAY_MS +
        Date.parse(`1970-01-01T${time}:00Z`),
    );
  const homes = new Map(units.map((unit) => [unit.id, unit]));
  const current = leases.filter(({ status, startDate }) => status === 'ACTIVE' && startDate <= now);
  // Whoever has said something once isn't asked again.
  const taken = new Set<string>();
  const take = (found: PlannedLease | undefined) => {
    if (found) taken.add(found.tenantId);
    return found?.tenantId;
  };
  const from = (fits: (lease: PlannedLease) => boolean, order?: (a: PlannedLease) => number) =>
    take(
      current
        .filter((lease) => !taken.has(lease.tenantId) && fits(lease))
        .sort((a, b) => (order ? order(a) - order(b) : 0))[0],
    );
  const first = from(() => true)!;
  const leaves = from(
    ({ id }) => leaving.has(id),
    ({ endDate }) => endDate.getTime(),
  );
  const offered = from(({ id }) => offers.some(({ leaseId, agreed }) => leaseId === id && !agreed));
  const movedIn = from(
    ({ renewal, id }) => !renewal && !leaving.has(id),
    ({ startDate }) => -startDate.getTime(),
  );
  const slugOf = ({ unitId }: PlannedLease) => homes.get(unitId)!.propertySlug;
  const byMail = from((lease) => slugOf(lease) === 'congress');
  const harbor = current.filter((lease) => slugOf(lease) === 'harbor');
  const neighbors = harbor.map(({ tenantId }) => tenantId);
  // Every third of them hasn't got around to a login, and one in four hasn't looked yet.
  const signedUp = neighbors.filter((id, index) => index % 3 && id !== byMail);
  const talk = (tenant: string | undefined, lines: Omit<SampleMessage, 'to'>[]): SampleMessage[] =>
    tenant ? lines.map((line) => ({ seen: true, ...line, to: { tenant } })) : [];
  const messages: SampleMessage[] = [
    ...talk(first, [
      {
        asks: true,
        text: 'Hi Jordan, is it all right if I put up two shelves in the living room?',
        photo: { name: 'Living room.png', scene: 'living', hue: 'mint' },
        at: ago(6, '17:42'),
      },
      {
        text: 'Sure. Please fill the holes again before you move out.',
        at: ago(5, '09:05'),
      },
      { asks: true, text: 'Will do. Thank you!', at: ago(5, '09:31') },
      {
        text: 'The gutters are being cleaned on Thursday between 9 and 11. Nobody has to come inside.',
        at: ago(1, '16:20'),
        seen: false,
      },
    ]),
    ...talk(leaves, [
      {
        text: 'Thanks for letting me know that you’re moving out. Could we walk through the home together on your last day?',
        at: ago(4, '10:12'),
      },
      { asks: true, text: 'Yes, after 4 works best for me.', at: ago(4, '18:50') },
      {
        asks: true,
        text: 'Where should I leave the keys and the garage opener?',
        at: ago(1, '20:14'),
        seen: false,
      },
    ]),
    ...talk(offered, [
      {
        text: 'I’ve sent you an offer for another year. Let me know if you have any questions.',
        at: ago(4, '11:00'),
      },
      {
        asks: true,
        text: 'Thanks! Would you also do 10 months instead of 12?',
        at: ago(1, '19:05'),
        seen: false,
      },
    ]),
    ...talk(movedIn, [
      {
        asks: true,
        text: 'The mailbox key doesn’t fit. Is there another one?',
        at: ago(2, '08:15'),
      },
      { text: 'Sorry about that! I’ll bring you a new one today after 4.', at: ago(2, '08:52') },
      { asks: true, text: 'It works. Thanks for being so quick!', at: ago(2, '17:20') },
    ]),
    ...talk(byMail, [
      {
        text: 'Your new washer arrives on Wednesday between 9 and 12. I’ll let them in, so you don’t have to be home.',
        // Recent enough for the server to email it: this is the one without a login.
        at: ago(2, '15:30'),
        seen: false,
      },
    ]),
    ...(neighbors.length
      ? [
          {
            to: { building: propertyId('harbor') },
            text: 'The elevator is being serviced on Thursday from 8 to 12. The stairs on both sides stay open.',
            at: ago(1, '10:00'),
            seen: signedUp.filter((_, index) => index % 4),
          },
        ]
      : []),
  ];
  return {
    messages,
    /** Besides the one whose password everybody knows. */
    logins: [
      ...new Set([leaves, offered, movedIn, ...signedUp].filter((id) => id !== undefined)),
    ].filter((id) => id !== first),
  };
}
