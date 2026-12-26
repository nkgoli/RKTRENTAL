import type { Prisma } from '@prisma/client';
import { kindOf, slugOf, type Pets } from '../../src/lib/listings/core';

const DAY_MS = 86_400_000;

/** What the pages of the homes that are free say, one after the other. */
const SAYS: { text: string; pets: Pets; moveInFee: number | null }[] = [
  {
    text: 'Bright rooms on a quiet street, with a kitchen big enough for a table.\n\nOne parking space comes with the home. The bus to downtown stops around the corner.',
    pets: 'CATS',
    moveInFee: 150,
  },
  {
    text: 'Freshly painted, with new floors in the living room.\n\nThe grocery store and the park are both a five-minute walk away.',
    pets: 'BOTH',
    moveInFee: null,
  },
  {
    text: 'Tall windows on two sides, and plenty of storage by the front door.\n\nThe lease can start on any day.',
    pets: 'NONE',
    moveInFee: null,
  },
];

type Home = Pick<Prisma.UnitCreateManyInput, 'id' | 'number' | 'bedrooms' | 'listedRent'> & {
  propertySlug: string;
  index: number;
  inBuilding: boolean;
};

/** The page of one of these homes: what it says, and who asked about it. */
export function planListing(home: Home, place: number, now: Date) {
  const { text, pets, moveInFee } = SAYS[place % SAYS.length]!;
  const ago = (days: number) => new Date(now.getTime() - days * DAY_MS);
  const since = ago(4 + place * 3);
  const kind = kindOf({
    bedrooms: home.bedrooms ?? null,
    number: home.number,
    inBuilding: home.inBuilding,
    city: 'Austin',
  });
  const questions = [
    {
      name: 'Grace Turner',
      email: 'grace.turner@example.com',
      phone: '(512) 555-0188',
      text: 'Is there space for two cars, and could I see it on Saturday?',
      createdAt: ago(1),
    },
    {
      name: 'Owen Blake',
      email: 'owen.blake@example.com',
      text: 'Are water and trash part of the rent?',
      createdAt: ago(3),
      answeredAt: ago(2),
    },
  ];
  return {
    slug: `${slugOf(kind)}-${home.propertySlug.slice(0, 2)}${String(home.index + 1).padStart(2, '0')}`,
    openSince: since,
    createdAt: since,
    openedById: 'seed-jordan-mills',
    deposit: home.listedRent,
    moveInFee,
    pets,
    text,
    phone: '(512) 555-0100',
    questions: place < 2 ? [questions[place]!] : [],
  };
}
