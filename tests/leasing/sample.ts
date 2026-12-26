import type { HomeLease } from '@/lib/homes/types';
import type { Applicant, Invited, Leasing, Opening, Paper } from '@/lib/leasing/types';
import type { OpenListing } from '@/lib/listings/offered';
import type { Question } from '@/lib/listings/questions';
import { home, TODAY, until, vacant } from '../homes/sample';
import { offeredHome } from '../listings/sample';

const building = { id: 'maple', name: 'Maple Court' };

/** Somebody with a clean report who earns four times the rent of $1,850. */
export const applicant = (id: string, over: Partial<Applicant> = {}): Applicant => ({
  id,
  name: `${id[0].toUpperCase()}${id.slice(1)} Lee`,
  group: null,
  stage: 'ready',
  screens: false,
  incomeCents: 740_000,
  credit: 742,
  background: 'clear',
  evictions: 'clear',
  movesIn: '2027-01-15',
  applied: '2026-12-20',
  chosen: null,
  ...over,
});

export const paper = (over: Partial<Paper> = {}): Paper => ({
  id: 'next',
  who: 'Mia Chen',
  rentCents: 188_000,
  from: '2027-02-01',
  to: '2028-01-31',
  state: 'draft',
  signed: 0,
  of: 0,
  ...over,
});

/** Somebody who got a link to apply today. */
export const invitedAs = (id: string, over: Partial<Invited> = {}): Invited => ({
  id,
  name: `${id[0].toUpperCase()}${id.slice(1)} Lee`,
  state: 'sent',
  sent: TODAY,
  asked: false,
  ...over,
});

/** What somebody wants to know about a home. */
export const question = (id: string, over: Partial<Question> = {}): Question => ({
  id,
  name: `${id[0].toUpperCase()}${id.slice(1)} Lee`,
  email: `${id}@example.com`,
  phone: null,
  text: 'Is there parking?',
  asked: '2026-12-23',
  answered: false,
  ...over,
});

/** A home everybody can see since the 20th. */
export const listed = (over: Partial<OpenListing['home']> = {}): OpenListing => ({
  since: '2026-12-20',
  landlord: 'harbor-homes',
  home: offeredHome(over),
});

const none = {
  free: null,
  before: null,
  applicants: [],
  invited: [],
  paper: null,
  listing: null,
  questions: [],
};

/** A vacant home that asks for $1,850. */
export const toFill = (id: string, over: Partial<Opening> = {}): Opening => ({
  ...none,
  group: 'fill',
  home: vacant(id),
  building,
  askCents: 185_000,
  ...over,
});

/** A lease until the end of January, unless a test says otherwise. */
export const toRenew = (
  id: string,
  { offer = null, to = '2027-01-31', ...over }: Partial<Opening & HomeLease> = {},
): Opening => ({
  ...none,
  group: 'renew',
  home: home(id, { lease: { ...until(to, null, null, offer).lease, id: `l-${id}` } }),
  building,
  askCents: 185_000,
  free: '2027-02-01',
  before: `l-${id}`,
  ...over,
});

/** An offer of $1,880 for another year that nobody has answered. */
export const offer = (over: Partial<NonNullable<HomeLease['offer']>> = {}) => ({
  id: 'o1',
  rentCents: 188_000,
  until: '2028-01-31',
  sent: '2026-12-22',
  reminded: null,
  answer: null,
  answered: null,
  ...over,
});

export const leasing = (openings: Opening[], over: Partial<Leasing> = {}): Leasing => ({
  today: TODAY,
  rules: { incomeTimes: 3, credit: 700 },
  noInvites: '',
  page: null,
  any: true,
  openings,
  ...over,
});
