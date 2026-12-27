import { namesThem } from '@/lib/esign/signers';
import { readPeople, type NewTenant, type SignedLeaseProblems } from './bring-in-fields';
import { parseLeaseDate } from './core';
import type { PeopleOptions } from './people';

/** What the forms for the people of a lease show and send. Safe in the browser. */

/** Who is on a lease, and what is signed under it. */
export type Under = {
  /** Its tenants by their ids. */
  people: string[];
  /** Everyone has signed it in the app, or it was sent and not everyone has. */
  signing: 'signed' | 'sent' | null;
  /** The tenants that the copy names. */
  signers: string[];
};

/** What names others than these: what everyone has signed, or what they were sent to sign. */
export const staleFor = (
  { signing, signers }: Under,
  people: readonly string[],
): Under['signing'] => (namesThem(signers, people) ? null : signing);

export type Renter = {
  id: string;
  name: string;
  /** "2026-12-03": the day they moved in. */
  since: string;
  /** The day they moved out, if that was before the others. */
  left: string | null;
  /** It is on, or was turned off when they left. Only said to whoever keeps the books. */
  autopay: boolean;
};

/** Everything that those forms go by. */
export type PeopleView = Under & {
  today: string;
  start: string;
  /** The last day somebody can move in or out; null while nothing ends the lease. */
  last: string | null;
  started: boolean;
  renters: Renter[];
  /** The leases that follow for these people. */
  later: Under[];
};

/** Whether somebody can have moved out by now while others stay. */
export const canLeave = ({ started, people, today }: PeopleView, { since, left }: Renter) =>
  started && people.length > 1 && !left && since <= today;

type Parsed<T> = { ok: true; data: T } | { ok: false; problems: SignedLeaseProblems };

const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim();

/** A day somebody moved in or out. */
export function readDay(
  form: FormData,
  name: 'joined' | 'left',
  problems: SignedLeaseProblems,
): Date | undefined {
  const day = parseLeaseDate(text(form, name));
  if (!day) problems[name] = 'Enter a valid date.';
  return day ?? undefined;
}

/** Somebody who moves in with the others: a tenant there is, or one that was typed in. */
export function parseNewPerson(
  form: FormData,
): Parsed<{ known?: string; person?: NewTenant; joined?: Date }> {
  const problems: SignedLeaseProblems = {};
  const {
    known: [known],
    tenants: [person],
  } = readPeople(form, problems);
  const joined = readDay(form, 'joined', problems);
  if (Object.keys(problems).length) return { ok: false, problems };
  return { ok: true, data: { ...(known ? { known } : { person }), joined } };
}

/** What goes with it: the leases that follow, and what becomes of the signatures. */
export function readFollows(form: FormData): Pick<PeopleOptions, 'next' | 'signatures'> {
  const signatures = text(form, 'signatures');
  return {
    next: form.get('next') === 'on',
    signatures: signatures === 'keep' || signatures === 'again' ? signatures : 'ask',
  };
}
