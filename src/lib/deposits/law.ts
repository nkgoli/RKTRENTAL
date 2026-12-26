import { stateLaw } from '@/lib/lease-create/state-leases';
import { stateCode, type StateCode } from '@/lib/lease-create/us-states';

/**
 * Until when a deposit has to go back, and what a state wants to read in the letter. The periods are
 * those of the leases (`lease-create/state-law.ts`).
 */

const DAY_MS = 86_400_000;
const daysAfter = (date: Date, days: number) => new Date(date.getTime() + days * DAY_MS);

type Period = { count: number; unit: 'day' | 'business day' | 'week' | 'month' };

const NUMBERS: Record<string, number> = {
  ...{ a: 1, one: 1, two: 2, three: 3, four: 4, ten: 10, fourteen: 14, fifteen: 15, twenty: 20 },
  ...{ 'twenty-one': 21, thirty: 30, 'forty-five': 45, sixty: 60 },
};
const PERIOD = new RegExp(
  `(\\d+|\\b(?:${Object.keys(NUMBERS).join('|')}))\\)?[\\s-]+(?:calendar )?(business |working )?(day|week|month)s?\\b`,
  'i',
);

/** "30 days", "14 business days", "thirty (30) days", "one month"; null where nothing like it is there. */
function periodIn(text: string): Period | null {
  const found = PERIOD.exec(text);
  if (!found) return null;
  const [, count, business, unit] = found;
  return {
    count: Number(count) || NUMBERS[count.toLowerCase()],
    unit: business ? 'business day' : (unit.toLowerCase() as 'day' | 'week' | 'month'),
  };
}

function after(start: Date, { count, unit }: Period): Date {
  if (unit === 'day') return daysAfter(start, count);
  if (unit === 'week') return daysAfter(start, 7 * count);
  if (unit === 'month') {
    const month = start.getUTCMonth() + count;
    const last = new Date(Date.UTC(start.getUTCFullYear(), month + 1, 0)).getUTCDate();
    return new Date(Date.UTC(start.getUTCFullYear(), month, Math.min(start.getUTCDate(), last)));
  }
  let day = start;
  for (let left = count; left > 0;) {
    day = daysAfter(day, 1);
    if (day.getUTCDay() % 6) left--;
  }
  return day;
}

type Case = {
  /** Something comes off the deposit. */
  claims: boolean;
  /** The lease went on from month to month in the end. */
  monthly: boolean;
};

/** The part of "15 days (30 days if Landlord makes deductions)" that counts. */
export function periodFor(within: string, { claims, monthly }: Case): string {
  // A number written twice, "thirty (30) days", is no second period.
  const text = within.replace(/\b[a-z-]+ \((\d+)\)/gi, '$1');
  const [, usual, other, when] = /^([^(]*)\(([^)]*?)( if [^)]*)\)/i.exec(text) ?? [];
  if (!usual) return text.replace(/\s*\(.*$/, '').trim();
  const counts = /deduct|claim/i.test(when)
    ? claims
    : /month[ -]to[ -]month/i.test(when) && monthly;
  return (counts ? other : usual).trim();
}

/** The last day for it, or null where neither the lease nor the state says. */
export function dueBy(within: string | null, lastDay: Date, which: Case): Date | null {
  const period = within && periodIn(periodFor(within, which));
  return period ? after(lastDay, period) : null;
}

/** What their lease says about it, or else the state's law; null where neither names a time. */
export function periodOf(fromLease: string | null, state: string | null): string | null {
  const law = stateLaw(state)?.rules.deposit_return_period?.value;
  return [fromLease, law].find((text) => text && periodIn(text)) ?? null;
}

export type Demand = {
  /** What the letter has to say, where money is kept. */
  words?: (letter: { claim: string; address: string }) => string;
  /** In large bold type. */
  loud?: boolean;
  /** Above the signature. */
  sworn?: string;
  /** How the letter has to reach them, besides an email. */
  send?: string;
};

const DEMANDS: Partial<Record<StateCode, Demand>> = {
  FL: {
    words: ({ claim, address }) =>
      `This is a notice of my intention to impose a claim for damages in the amount of ${claim} upon your security deposit, due to the deductions listed above. It is sent to you as required by s. 83.49(3), Florida Statutes. You are hereby notified that you must object in writing to this deduction from your security deposit within 15 days from the time you receive this notice or I will be authorized to deduct my claim from your security deposit. Your objection must be sent to ${address}.`,
    send: 'Certified mail',
  },
  MI: {
    words: () =>
      'You must respond to this notice by mail within 7 days after receipt of same, otherwise you will forfeit the amount claimed for damages.',
    loud: true,
    send: 'By mail',
  },
  MA: { sworn: 'Signed under the pains and penalties of perjury.', send: 'Signed by hand' },
};

/** What a state wants of a letter that keeps some of the deposit. */
export const demandOf = (state: string | null): Demand => {
  const code = stateCode(state);
  return (code && DEMANDS[code]) || {};
};
