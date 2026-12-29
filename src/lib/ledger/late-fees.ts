import { lateFeeLimit, stateLaw } from '@/lib/lease-create/state-leases';
import {
  computeBalance,
  dayBefore,
  EARLY_DAYS,
  graceEnd,
  lateFeeKey,
  rentKey,
  rentParts,
  settle,
  startOfUtcDay,
  type Cents,
  type ChargeAllocation,
  type LeaseTerms,
  type LedgerCharge,
  type LedgerPayment,
  type NewCharge,
  type Timed,
} from './core';

/**
 * Late fees: which month's rent earns one, and how much it is. The lease names the fee and the days of
 * grace, and the law of its state can limit both. A manager adds a fee by hand (`assessLateFee`). With
 * automatic late fees on, the app does (`feesToAdd`), and takes one back once it knows that the rent was
 * there in time (`feesToCorrect`). Pure rules like those in `core.ts`, and for the server: they come with
 * the law of every state.
 */

export type FeeLease = LeaseTerms & {
  /** Where the home is. */
  state: string | null;
  /** The due days of rent that autopay was to take, and the app couldn't. */
  missed?: readonly Date[];
};

/** A charge, and what only its row knows. */
export type StoredCharge = LedgerCharge & {
  createdAt: Date;
  /** The app added this late fee by itself. */
  automatic: boolean;
};

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const daysAfter = (date: Date, days: number) => new Date(date.getTime() + days * DAY_MS);

/** The days of grace that the lease gives, or its state where that gives more. */
export const daysOfGrace = ({ graceDays, state }: Pick<FeeLease, 'graceDays' | 'state'>): number =>
  Math.max(graceDays, stateLaw(state)?.graceDays?.days ?? 0);

/** The last day on which rent can be paid without a fee. */
export const lastDayToPay = (lease: Pick<FeeLease, 'graceDays' | 'state'>, rent: Timed): Date =>
  graceEnd(rent, daysOfGrace(lease));

/** When a day is over in every state: at noon UTC of the next one, it is past midnight in Hawaii. */
const overAt = (day: Date) => new Date(day.getTime() + 36 * HOUR_MS);

/** What the lease asks for, or less where the state allows less. */
export function lateFeeFor(
  { lateFeeCents, state }: Pick<FeeLease, 'lateFeeCents' | 'state'>,
  rentCents: Cents,
  unpaidCents: Cents,
): Cents {
  const most = lateFeeLimit(state, rentCents / 100, unpaidCents / 100);
  return most ? Math.min(lateFeeCents, Math.round(most.amount * 100)) : lateFeeCents;
}

/** The same for a charge. It is for the rent alone: what comes with it, like parking, doesn't raise it. */
function feeFor(lease: FeeLease, charge: LedgerCharge, unpaidCents: Cents): Cents {
  const [rent] = rentParts(lease, charge);
  const cents = Math.min(charge.amountCents, rent?.cents ?? charge.amountCents);
  return lateFeeFor(lease, cents, Math.min(unpaidCents, cents));
}

/** What open rent costs more once its last day is over, or null where the lease adds nothing. */
export function feeAhead(
  lease: FeeLease,
  { charge, outstandingCents }: Pick<ChargeAllocation, 'charge' | 'outstandingCents'>,
): { cents: Cents; after: Date } | null {
  const cents = feeFor(lease, charge, outstandingCents);
  return cents > 0 ? { cents, after: lastDayToPay(lease, charge) } : null;
}

export type LateFeeDecision =
  | { eligible: true; fee: NewCharge }
  | {
      eligible: false;
      reason: 'no-fee' | 'no-rent-charge' | 'paid' | 'in-grace' | 'already-applied';
    };

/**
 * Whether a manager can add a late fee for a month: once, while its rent is unpaid after the days of
 * grace.
 */
export function assessLateFee(
  lease: FeeLease,
  month: string,
  charges: LedgerCharge[],
  payments: LedgerPayment[],
  asOf: Date,
): LateFeeDecision {
  if (lease.lateFeeCents <= 0) return { eligible: false, reason: 'no-fee' };
  const key = rentKey(lease.id, month);
  const description = lateFeeKey(lease.id, month);
  const rent = charges.find((charge) => charge.description === key);
  if (!rent) return { eligible: false, reason: 'no-rent-charge' };
  if (charges.some((charge) => charge.description === description))
    return { eligible: false, reason: 'already-applied' };
  if (startOfUtcDay(asOf) <= lastDayToPay(lease, rent))
    return { eligible: false, reason: 'in-grace' };
  const { outstandingCents = 0 } =
    computeBalance(charges, payments, asOf).allocations.find(({ charge }) => charge === rent) ?? {};
  if (outstandingCents <= 0) return { eligible: false, reason: 'paid' };
  const amountCents = feeFor(lease, rent, outstandingCents);
  if (amountCents <= 0) return { eligible: false, reason: 'no-fee' };
  return {
    eligible: true,
    fee: {
      leaseId: lease.id,
      kind: 'LATE_FEE',
      amountCents,
      dueDate: startOfUtcDay(asOf),
      description,
    },
  };
}

// ---------------------------------------------------------------------------------- by the app itself

type Sent = LedgerPayment & { paidAt: Date };

/**
 * The money that was sent by the end of a day. Of what a manager wrote down that is the date they gave,
 * else the moment it was sent, whenever it arrived. What went back later was there in time too.
 */
function sentBy(payments: LedgerPayment[], day: Date): Sent[] {
  const over = overAt(day);
  const byId = new Map(payments.map((payment) => [payment.id, payment]));
  return payments.flatMap((payment): Sent[] => {
    const { status, refundedAt } = payment;
    if (status === 'FAILED') return [];
    if (status === 'REFUNDED' && !(refundedAt && refundedAt >= over)) return [];
    // A part that went back is a payment of its own, with the day on which it did.
    const [, first] = /^(?:refund|deposit):([^:]+):/.exec(payment.providerReference ?? '') ?? [];
    const { providerReference: by, paidAt, createdAt } = byId.get(first) ?? payment;
    const [sentAt] = [paidAt, createdAt]
      .filter((at) => at instanceof Date)
      .sort((a, b) => a.getTime() - b.getTime());
    if (!sentAt) return [];
    const inTime = !by || by.startsWith('manual:') ? startOfUtcDay(sentAt) <= day : sentAt < over;
    return inTime ? [{ ...payment, status: 'SUCCEEDED', paidAt: sentAt }] : [];
  });
}

/**
 * The late fee that a month's rent earned by not being there on its last day, or 0. Only charges that
 * the app knew of then count, and none for more than it was at first.
 *
 * Whoever paid that month's rent is on time, also where a smaller debt from before took some of the
 * money; and what went to a late fee is never the reason for another one. Where no more is missing than
 * the fee itself, it is left to the manager.
 */
function earnedFee(
  lease: FeeLease,
  { rent, day }: { rent: StoredCharge; day: Date },
  charges: StoredCharge[],
  payments: LedgerPayment[],
): Cents {
  const known = charges
    .filter(({ dueDate, createdAt }) => dueDate <= day && createdAt < overAt(day))
    .map(({ amountCents, originalCents, ...charge }) => ({
      ...charge,
      amountCents: Math.min(amountCents, originalCents ?? amountCents),
    }));
  const settled = settle(known, sentBy(payments, day));
  const own = known.find(({ description }) => description === rent.description);
  const parts = own && settled.get(own);
  if (!own || !parts) return 0;
  const missing = own.amountCents - parts.reduce((sum, { cents }) => sum + cents, 0);
  const early = daysAfter(rent.dueDate, -EARLY_DAYS);
  const paidFor = new Set(parts.map(({ payment }) => payment));
  let [aside, fees] = [0, 0];
  for (const [charge, others] of settled)
    for (const { payment, cents } of charge === own ? [] : others)
      if (paidFor.has(payment) || (charge.kind === 'RENT' && payment.paidAt >= early)) {
        aside += cents;
        if (charge.kind === 'LATE_FEE') fees += cents;
      }
  const short = missing - (aside < own.amountCents ? aside : fees);
  const fee = feeFor(lease, { ...rent, amountCents: own.amountCents }, missing);
  return short > fee ? fee : 0;
}

/** How long after the last day the app still adds a fee. A server can have been off for some days. */
const ADD_WITHIN_DAYS = 14;
/** Rent that was due before then turned late too long ago. No lease gives more than 31 days of grace. */
export const FEE_DAYS = ADD_WITHIN_DAYS + 31;

type Adding = {
  /** When the app was told to add them. */
  since: Date;
  now: Date;
};

/** Whether rent turned late while the app adds fees, and not long ago. */
export function turnedLate(
  lease: Pick<FeeLease, 'graceDays' | 'state'>,
  rent: Timed,
  { since, now }: Adding,
): boolean {
  const over = overAt(lastDayToPay(lease, rent));
  return over > since && over <= now && now < daysAfter(over, ADD_WITHIN_DAYS);
}

/** The month that a charge is the rent of. The days before the first due day are none. */
export const monthOf = ({ leaseId, description }: LedgerCharge) => {
  const month = description?.slice(-7) ?? '';
  return description === rentKey(leaseId, month) ? month : null;
};

/** The fees to add by now, for rent that turned late since the app adds them. */
export function feesToAdd(
  lease: FeeLease,
  charges: StoredCharge[],
  payments: LedgerPayment[],
  adding: Adding,
): NewCharge[] {
  if (lease.lateFeeCents <= 0) return [];
  const have = new Set(charges.map(({ description }) => description));
  return charges.flatMap((rent): NewCharge[] => {
    const month = monthOf(rent);
    if (!month || have.has(lateFeeKey(lease.id, month))) return [];
    // That was no fault of the tenant's. A manager can still add one.
    if (lease.missed?.some((day) => day.getTime() === rent.dueDate.getTime())) return [];
    if (!turnedLate(lease, rent, adding)) return [];
    const day = lastDayToPay(lease, rent);
    const amountCents = earnedFee(lease, { rent, day }, charges, payments);
    return amountCents > 0
      ? [
          {
            leaseId: lease.id,
            kind: 'LATE_FEE',
            amountCents,
            dueDate: daysAfter(day, 1),
            description: lateFeeKey(lease.id, month),
          },
        ]
      : [];
  });
}

export type FeeToCorrect = {
  fee: StoredCharge;
  amountCents: Cents;
  /** Until when the rent can be paid, where they were given more time after the fee was added. */
  payBy: Date | null;
};

/**
 * The fees the app added that are too high by what is known now, and what they are: lower where less of
 * the rent was missing, or nothing where it was there, or can still be paid in time. What a manager made
 * of one stays, or goes.
 */
export function feesToCorrect(
  lease: FeeLease,
  charges: StoredCharge[],
  payments: LedgerPayment[],
): FeeToCorrect[] {
  return charges.flatMap((fee): FeeToCorrect[] => {
    if (!fee.automatic || fee.amountCents <= 0) return [];
    const rent = charges.find(
      (charge) => lateFeeKey(lease.id, monthOf(charge) ?? '') === fee.description,
    );
    // By the terms it was added with: its date says which day was the last one.
    const terms = { ...lease, lateFeeCents: fee.amountCents };
    const day = dayBefore(fee.dueDate);
    if (rent?.payBy && rent.payBy > day) return [{ fee, amountCents: 0, payBy: rent.payBy }];
    const amountCents = rent ? earnedFee(terms, { rent, day }, charges, payments) : 0;
    const right = amountCents >= fee.amountCents || (amountCents > 0 && fee.originalCents);
    return right ? [] : [{ fee, amountCents, payBy: null }];
  });
}
