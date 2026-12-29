import type { Side } from '@/lib/auth/person';
import { own } from '@/lib/own';

/** What a home was like, room by room: as somebody moved in, and as they left. */

export type At = 'MOVE_IN' | 'MOVE_OUT';
export const SIDES: readonly Side[] = ['LANDLORD', 'TENANT'];

export const AT_NAME: Record<At, string> = { MOVE_IN: 'Move-in', MOVE_OUT: 'Move-out' };
/** As it stands in an address. */
export const AT_WORD: Record<At, string> = { MOVE_IN: 'move-in', MOVE_OUT: 'move-out' };
const BY_WORD: Record<string, At> = { 'move-in': 'MOVE_IN', 'move-out': 'MOVE_OUT' };
export const atFrom = (word: unknown): At | null =>
  (typeof word === 'string' && own(BY_WORD, word)) || null;

export class ConditionError extends Error {}

export const ROOM_LENGTH = 40;
export const NOTE_LENGTH = 1000;
export const MOST_ROOMS = 40;
export const MOST_PHOTOS = 300;

type Home = {
  bedrooms: number | null;
  bathrooms: { toString(): string } | number | null;
  isImplicit: boolean;
};

const several = (name: string, count: number) =>
  count > 1 ? Array.from({ length: count }, (_, index) => `${name} ${index + 1}`) : [name];

/** What to begin with. A studio sleeps in its living room; half a bathroom is one, too. */
export function roomsOf({ bedrooms, bathrooms, isImplicit }: Home): string[] {
  const beds = Math.min(bedrooms ?? 1, 10);
  const baths = Math.min(Math.ceil(Number(bathrooms ?? 1)), 10);
  return [
    'Entry',
    'Living room',
    'Kitchen',
    ...(beds > 0 ? several('Bedroom', beds) : []),
    ...several('Bathroom', Math.max(baths, 1)),
    ...(isImplicit ? ['Outside'] : []),
    'Keys and meters',
  ];
}

const tidy = (value: unknown, line: boolean) =>
  typeof value === 'string' ? value.replace(line ? /\s+/g : /[^\S\n]+/g, ' ').trim() : '';

export function roomName(value: unknown): string {
  const name = tidy(value, true);
  if (!name) throw new ConditionError('Enter a name.');
  if (name.length > ROOM_LENGTH)
    throw new ConditionError(`Use up to ${ROOM_LENGTH} characters for the name.`);
  return name;
}

export function noteText(value: unknown): string {
  const text = tidy(value, false);
  if (!text) throw new ConditionError('Write something first.');
  if (text.length > NOTE_LENGTH)
    throw new ConditionError(`Use up to ${NOTE_LENGTH.toLocaleString('en-US')} characters.`);
  return text;
}

export type Confirmed = {
  on: string;
  by: string;
  /** They signed it on paper that day. This is who wrote it down here, and when. */
  paper?: { by: string; on: string };
} | null;

export type Entry = {
  id: string;
  /** Who added it, and when. */
  by: string;
  side: Side;
  on: string;
  /** When its words were changed last. */
  edited: string | null;
  /** Whoever looks at it can change it or take it away again. */
  mine: boolean;
  /** Either of the two. */
  text: string | null;
  photo: string | null;
};

export type Room = {
  id: string;
  name: string;
  entries: Entry[];
  /** The same room as they moved in, where they are leaving. */
  before: Entry[];
};

export type Report = {
  id: string;
  /** What `confirmReport` wants to know. */
  version: number;
  rooms: Room[];
  confirmed: Record<Side, Confirmed>;
  /** Both have confirmed it, or their deposit is settled: whoever looks at it can't change it any more. */
  closed: boolean;
  /** Their deposit is settled by it. */
  settled: boolean;
};

/** How far a report is, where only that is of interest. */
export type Progress = {
  at: At;
  photos: number;
  notes: number;
  /** The day each of them did, "2026-12-26". */
  confirmed: Record<Side, string | null>;
  closed: boolean;
};

/** A report as a line that leads to it, on the pages of a home, a lease or a tenant. */
export type ConditionLine = {
  at: At;
  /** What it is opened with. */
  leaseId: string;
  /** Those who move in or out. */
  who: string[];
  /** Around their day it is asked for. */
  due: boolean;
  /** Null while nobody has added anything. */
  progress: Progress | null;
};

/** The page of a report, for either side. */
export const conditionPath = (
  side: Side,
  { at, leaseId }: Pick<ConditionLine, 'at' | 'leaseId'>,
): string =>
  side === 'LANDLORD'
    ? `/leases/${leaseId}/condition?at=${AT_WORD[at]}`
    : `/condition?lease=${leaseId}&at=${AT_WORD[at]}`;

const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`;

/** "12 photos, 3 notes", or nothing while there are none. */
export const amountOf = ({ photos, notes }: Pick<Progress, 'photos' | 'notes'>): string =>
  [photos && plural(photos, 'photo'), notes && plural(notes, 'note')].filter(Boolean).join(', ');

/** What a report waits for, as whoever looks at it is told. `others` names who else has to confirm it. */
export function progressText(
  progress: Pick<Progress, 'photos' | 'notes' | 'confirmed' | 'closed'> | null,
  side: Side,
  others: string,
): string {
  if (!progress || !(progress.photos || progress.notes)) return 'Not started';
  if (progress.confirmed.LANDLORD && progress.confirmed.TENANT) return 'Confirmed';
  if (progress.closed) return amountOf(progress);
  const other: Side = side === 'TENANT' ? 'LANDLORD' : 'TENANT';
  if (progress.confirmed[other]) return 'Waiting for you';
  return progress.confirmed[side] ? `Waiting for ${others}` : amountOf(progress);
}
