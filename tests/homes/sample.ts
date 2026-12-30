import type { Side } from '@/lib/auth/person';
import type { At, ConditionLine } from '@/lib/condition/core';
import type { DepositLine } from '@/lib/deposits/core';
import type { Building, Home, HomeLease, Homes, OpenRepair, Site } from '@/lib/homes/types';
import type { Waiting } from '@/lib/messages/core';
import type { Today } from '@/lib/today/tasks';

export const TODAY = '2026-12-24';

/** A report on what a home was like, with a few photos, confirmed by these. */
export const condition = (
  at: At,
  confirmed: Partial<Record<Side, string>> | null = {},
  over: Partial<ConditionLine> = {},
): ConditionLine => ({
  at,
  leaseId: 'lease-1',
  who: ['Alex Rivera'],
  due: true,
  progress: confirmed && {
    at,
    photos: 12,
    notes: 3,
    confirmed: { LANDLORD: null, TENANT: null, ...confirmed },
    closed: Boolean(confirmed.LANDLORD && confirmed.TENANT),
  },
  ...over,
});

/** The deposit of somebody who left a few days ago, which waits to go back. */
export const deposit = (over: Partial<DepositLine> = {}): DepositLine => ({
  leaseId: 'lease-1',
  who: ['Alex Rivera'],
  left: '2026-12-20',
  due: '2027-01-19',
  cents: 185_000,
  short: 0,
  sent: null,
  ...over,
});

/** A let home whose December rent of $1,850 is in, unless a test says otherwise. */
export const home = (id: string, over: Partial<Home> = {}): Home => ({
  id,
  no: id.toUpperCase(),
  name: `Maple Court ${id.toUpperCase()}`,
  people: [
    { id: `t-${id}`, name: 'Alex Rivera', phone: '(512) 555-0100', email: 'alex@example.com' },
  ],
  rentCents: 185_000,
  state: 'paid',
  openCents: 0,
  lateSince: null,
  owesCents: 0,
  reminded: null,
  dueCents: 185_000,
  gotCents: 185_000,
  year: [...Array<'none'>(6).fill('none'), 'paid', 'slow', 'paid', 'paid', 'paid', 'paid'],
  autopay: [],
  spentCents: 0,
  otherIncomeCents: 0,
  lease: {
    id: `l-${id}`,
    from: '2026-07-01',
    to: '2027-11-30',
    monthly: null,
    leaves: null,
    next: null,
    offer: null,
  },
  starts: null,
  draft: null,
  repairs: [],
  condition: [],
  deposits: [],
  applicants: 0,
  applied: null,
  chosen: null,
  leftOver: null,
  listed: null,
  asked: null,
  files: [],
  photos: 0,
  ...{ notes: [], noteCount: 0 },
  ...over,
});

/** A lease that runs until a day, or from month to month, and what follows it. */
export const until = (
  to: string | null,
  next: HomeLease['next'] = null,
  leaves: string | null = null,
  offer: HomeLease['offer'] = null,
) => ({
  lease: {
    id: 'l',
    from: '2026-01-01',
    to,
    monthly: to ? null : '2026-10-01',
    leaves,
    next,
    offer,
  },
});

/** A home where nobody lives. */
export const vacant = (id: string, over: Partial<Home> = {}): Home =>
  home(id, {
    people: [],
    state: 'vacant',
    dueCents: 0,
    gotCents: 0,
    year: [],
    lease: null,
    ...over,
  });

export const repair = (id: string, over: Partial<OpenRepair> = {}): OpenRepair => ({
  id,
  title: 'Kitchen sink leak',
  urgent: false,
  status: 'NEW',
  vendor: null,
  since: '2026-12-20',
  bookedFor: null,
  ...over,
});

/** What a tenant wrote that nobody has read. */
export const message = (over: Partial<Waiting> = {}): Waiting => ({
  members: 't-1a',
  names: ['Alex Rivera'],
  home: { unitId: '1a', name: 'Maple Court 1A', no: '1A', left: false },
  by: 'Alex Rivera',
  text: 'When does the painter come?',
  at: '2026-12-23T16:00:00.000Z',
  day: '2026-12-23',
  ...over,
});

/** A building on its own, where nothing is broken. */
export const site = (over: Partial<Site> = {}): Site => ({
  id: 'maple',
  name: 'Maple Court',
  whole: true,
  repairs: [],
  spentCents: 0,
  otherIncomeCents: 0,
  ...{ notes: [], noteCount: 0 },
  ...over,
});

/** Homes side by side on one floor. */
export const building = (homes: Home[], over: Partial<Building> = {}): Building => ({
  ...site(),
  columns: homes.length,
  homes: homes.map((one, index) => ({ ...one, row: 1, column: index + 1 })),
  ...over,
});

export const homesOf = (...buildings: Building[]): Homes => ({
  month: TODAY.slice(0, 7),
  today: TODAY,
  buildings,
  bare: [],
});

export const today = (homes: Homes, over: Partial<Today> = {}): Today => ({
  who: { role: 'MANAGER' },
  homes,
  toSign: [],
  messages: [],
  trouble: null,
  starting: false,
  online: null,
  ...over,
});
