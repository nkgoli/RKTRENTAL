import type { ConditionLine } from '@/lib/condition/core';
import type { DepositLine } from '@/lib/deposits/core';
import type { Cents } from '@/lib/ledger/core';
import type { Noted } from '@/lib/notes/core';

/** Where a home's rent stands: open money that isn't late yet is due; `none` had nothing to pay. */
export type RentState = 'paid' | 'way' | 'late' | 'due' | 'none' | 'vacant';

/** One month's rent: paid, paid after its grace period, on its way, late, due, or none charged. */
export type MonthMark = 'paid' | 'slow' | 'way' | 'late' | 'due' | 'none';

export type Person = { id: string; name: string; phone: string | null; email: string | null };

/** Of somebody who lives there. */
export type Autopay = {
  /** Theirs, see `people`. */
  person: string;
  /** What it takes next, and on which day. Null when no more rent is to come. */
  next: { on: string; cents: Cents } | null;
  /** It couldn't get rent that is still open; or payments aren't connected, so it takes nothing. */
  trouble: 'failed' | 'paused' | null;
};

export type OpenRepair = {
  id: string;
  title: string;
  urgent: boolean;
  status: 'NEW' | 'ASSIGNED' | 'IN_PROGRESS';
  vendor: string | null;
  /** The day it was reported, "2026-12-24". */
  since: string;
  /** The day somebody comes, "2027-01-06". */
  bookedFor: string | null;
};

/** A new lease offered to those who live there. */
export type Offer = {
  id: string;
  rentCents: Cents;
  /** Its last day. */
  until: string;
  /** The day it was sent, and the last one it was sent again. */
  sent: string;
  reminded: string | null;
  answer: 'agreed' | 'declined' | null;
  /** The day they said so. */
  answered: string | null;
};

export type HomeLease = {
  id: string;
  from: string;
  /** Its last day; null once it goes from month to month. */
  to: string | null;
  /** The day that began. */
  monthly: string | null;
  /** The day they move out, once they have given notice. */
  leaves: string | null;
  /** The lease that follows it, for the same tenants or for others. */
  next: { id: string; from: string; to: string | null; same: boolean; who: string } | null;
  offer: Offer | null;
};

export type Draft = {
  id: string;
  /** Its first day, once that is written down. */
  from: string;
  who: string;
  /** The day it was last worked on. */
  edited: string;
  /** For those who live there now. */
  renews: boolean;
};

export type Home = Noted & {
  /** Of its unit. */
  id: string;
  /** What stands on its tile: "2A". A house has none. */
  no: string;
  /** "Maple Court 2A", or the name of the house. */
  name: string;
  people: Person[];
  /** A month. For a vacant home, what is asked. */
  rentCents: Cents;
  state: RentState;
  /** What is late, due or on its way. */
  openCents: Cents;
  /** The day the oldest of the late rent was due. */
  lateSince: string | null;
  /** Everything they still have to send by today, also what isn't rent. */
  owesCents: Cents;
  /** The day of the last reminder about it, within a month. */
  reminded: string | null;
  /** This month's rent, and how much of it is in. */
  dueCents: Cents;
  gotCents: Cents;
  /** The last twelve months, this one last. */
  year: MonthMark[];
  autopay: Autopay[];
  /** What was spent on it alone this year, and what came in for it besides the rent. */
  spentCents: Cents;
  otherIncomeCents: Cents;
  lease: HomeLease | null;
  /** Let again: the lease that starts on a vacant home. */
  starts: { id: string; from: string; who: string } | null;
  /** A lease that is still being written for it. */
  draft: Draft | null;
  repairs: OpenRepair[];
  /** What it is like as somebody moves in or out. */
  condition: ConditionLine[];
  /** Those that wait to go back to whoever has left, and those that went back lately. */
  deposits: DepositLine[];
  /** Those nobody has decided on. */
  applicants: number;
  /** The day the last of them applied. */
  applied: string | null;
  /** Whoever gets it next, and the day that was decided. */
  chosen: { who: string; on: string } | null;
  /** Those who applied and didn't get it, and nobody has told them yet: since when. */
  leftOver: { people: { id: string; name: string }[]; since: string } | null;
  /** The day its page was opened, as long as everybody can see it. */
  listed: string | null;
  /** How many asked something about it and still wait, and since when. */
  asked: { count: number; since: string } | null;
  files: {
    id: string;
    name: string;
    /** It says what became of a deposit. */
    letter?: true;
  }[];
  photos: number;
};

/** A building on its own, and what is broken in none of its homes: its hall, its roof, its boiler. */
export type Site = Noted & {
  /** Of its property. */
  id: string;
  name: string;
  /** Something can be about all of it. A house is no more than its one home. */
  whole: boolean;
  repairs: OpenRepair[];
  /** What was spent on it and on its homes this year, and what came in for them besides the rent. */
  spentCents: Cents;
  otherIncomeCents: Cents;
};

export type Building = Site & {
  columns: number;
  /** Top floor first; `row` and `column` count from 1. */
  homes: (Home & { row: number; column: number })[];
};

export type Homes = {
  /** Of the rent, "2026-12": the month in UTC, which decides what is due. */
  month: string;
  /** Today where they are looked at, "2026-12-24". */
  today: string;
  buildings: Building[];
  /** Buildings that have no home yet, or none any more. */
  bare: Site[];
};
