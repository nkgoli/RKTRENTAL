import type { PrismaClient } from '@prisma/client';
import type { Person } from '../../src/lib/auth/person';
import { buildingPlace, EVERYWHERE, leasePlace, whereOf } from '../../src/lib/rules/core';
import { sendRuleMails } from '../../src/lib/rules/news';
import { saveRule } from '../../src/lib/rules/store';
import { mailKey } from '../../src/lib/rules/told';
import type { StorageAdapter } from '../../src/lib/storage/types';
import { picturePng, type SceneName } from './image';
import type { Hue } from './looks';
import { keptChannel } from './mail';

const DAY_MS = 86_400_000;

export type SampleRule = {
  title: string;
  text: string;
  place: string;
  startsOn: Date;
  /** When it was written, and emailed to those who rented there. */
  at: Date;
  photo?: { name: string; scene: SceneName; hue: Hue };
};

/** One rule that everybody has known for months, one that is about to count in a building, and one for a home. */
export function planRules(
  { propertyId, leaseId }: { propertyId: string; leaseId: string },
  now: Date,
): SampleRule[] {
  const day = (away: number, time = '00:00') =>
    new Date(
      (Math.floor(now.getTime() / DAY_MS) + away) * DAY_MS + Date.parse(`1970-01-01T${time}:00Z`),
    );
  return [
    {
      title: 'Quiet hours',
      text: 'Keep noise down from 10 PM to 7 AM.',
      place: EVERYWHERE,
      startsOn: day(-180),
      at: day(-211, '10:05'),
    },
    {
      title: 'Grills and open flames',
      text: 'Do not use grills, fire pits or other outdoor flames on a balcony or within 10 feet of the building. The grill in the courtyard is for everybody.',
      place: buildingPlace(propertyId),
      startsOn: day(21),
      at: day(-9, '09:40'),
    },
    {
      title: 'Second parking space',
      text: 'Space 12 is yours as well. Keep the permit where it can be seen.',
      place: leasePlace(leaseId),
      startsOn: day(-5),
      at: day(-5, '09:10'),
      photo: { name: 'Space 12.png', scene: 'parking', hue: 'mint' },
    },
  ];
}

/** Adds them in the way the app does it, with the emails as a sandbox keeps them. */
export async function fillRules(
  rules: readonly SampleRule[],
  { organizationId, name }: Pick<Person, 'organizationId' | 'name'>,
  { client, storage }: { client: PrismaClient; storage: StorageAdapter },
) {
  const channel = await keptChannel(organizationId, client);
  for (const [index, { title, text, place, startsOn, at, photo }] of rules.entries()) {
    const { id } = await saveRule(
      { organizationId, name },
      null,
      { title, text, where: whereOf(place)!, startsOn, keep: [], tell: true },
      {
        files: photo
          ? [{ name: photo.name, type: 'image/png', body: picturePng(photo.scene, photo.hue) }]
          : [],
        key: `sample-house-rule-${String(index).padStart(4, '0')}`,
      },
      { client, storage, now: at },
    );
    await sendRuleMails(organizationId, channel, { client, now: at, only: [id] });
    await client.emailDelivery.updateMany({
      where: { organizationId, eventKey: mailKey(id, 1) },
      data: { sentAt: at, finishedAt: at },
    });
  }
}
