/**
 * Pure rent-ledger rules. Everything here works on integer cents and UTC dates, never touches the
 * database and never reads the clock, so every result is reproducible from its inputs.
 *
 * Conventions:
 * - Rent is due on the lease's selected day (1–28) for each billing cycle it covers. A lease that goes
 *   on after its end date covers every month until they move out or the next lease on its home starts.
 * - The first and the last cycle are charged by the day where they aren't whole, unless the lease says
 *   otherwise. The parts of a cycle add up to one month's rent, also when two leases share it.
 * - A charge is identified by a deterministic key (`rent:<lease>:<YYYY-MM>`, `late-fee:<lease>:<YYYY-MM>`,
 *   `prorated:<lease>:<YYYY-MM-DD>` for rent from another day than the due day) stored in
 *   Charge.description, so planning is idempotent.
 * - Another rent, or another due day, begins with a month of rent (`steps`). Where the due day moves, the
 *   days up to the first new one are a charge of their own.
 * - What is charged with the rent of some months, like parking, and what is taken off it, is part of that
 *   rent (`extras`): there is one charge for a month, and it is paid, late or prorated as a whole.
 * - Only SUCCEEDED payments settle charges. PENDING payments are tracked separately; FAILED and
 *   REFUNDED payments never count.
 * - Payments settle rent first, then deposits, then fees (`settle`).
 */

import { goesOn, lastDay, rentPeriods, type LeaseTermName } from '@/lib/leases/current';

export type Cents = number;
export type ChargeKindName = 'RENT' | 'LATE_FEE' | 'DEPOSIT' | 'OTHER';
export type PaymentStatusName = 'PENDING' | 'SUCCEEDED' | 'FAILED' | 'REFUNDED';
/** How money that a manager got outside the app was paid. */
export type PaidWithName =
  | 'CHECK'
  | 'CASH'
  | 'ZELLE'
  | 'VENMO'
  | 'MONEY_ORDER'
  | 'BANK_TRANSFER'
  | 'PAYPAL'
  | 'CASH_APP'
  | 'CARD'
  | 'OTHER';

/** The rent from one day on, and the day of the month it is due. */
export type RentStep = { from: Date; rentCents: Cents; dueDay: number };

/** The same as a lease stores it. */
export type StoredStep = { from: string; rent: string; dueDay: number };
/** The steps of a lease as they are stored, or null where nothing about its rent changes. */
export const readSteps = (stored: unknown): RentStep[] | null =>
  Array.isArray(stored) && stored.length > 1
    ? (stored as StoredStep[]).map(({ from, rent, dueDay }) => ({
        from: new Date(from),
        rentCents: toCents(rent),
        dueDay,
      }))
    : null;

/**
 * What is charged with the rent of some months, like parking, or taken off it where it is below zero. A
 * month is the one that its rent begins in.
 */
export type RentExtra = {
  id: string;
  name: string;
  cents: Cents;
  /** The first and the last month with it, both YYYY-MM. Null: from the start, and until further notice. */
  from: string | null;
  until: string | null;
};

/** The same as a lease stores it. */
export type StoredExtra = Omit<RentExtra, 'cents'> & { amount: string };
export const readExtras = (stored: unknown): RentExtra[] =>
  Array.isArray(stored)
    ? (stored as StoredExtra[]).map(({ id, name, amount, from, until }) => ({
        ...{ id, name, from, until },
        cents: toCents(amount),
      }))
    : [];

/** What a manager made of rent that is still to come. Null for what stays as the lease says. */
export type ComingRent = { cents: Cents | null; payBy: Date | null };

/** The same as a lease stores it, by the key of the charge that it is going to be. */
export type StoredComing = Record<string, { amount: string | null; payBy: string | null }>;
export const readComing = (stored: unknown): ReadonlyMap<string, ComingRent> | null =>
  stored && typeof stored === 'object'
    ? new Map(
        Object.entries(stored as StoredComing).map(([key, { amount, payBy }]) => [
          key,
          {
            cents: amount === null ? null : toCents(amount),
            payBy: payBy ? new Date(payBy) : null,
          },
        ]),
      )
    : null;

type RentRecord = {
  monthlyRent: string | number | { toString(): string };
  rentDueDay?: number;
  rentSteps?: unknown;
};
/** What the record of a lease says about its rent alone, and when that is due. */
export const baseTerms = (lease: RentRecord) => ({
  monthlyRentCents: toCents(lease.monthlyRent),
  rentDueDay: lease.rentDueDay ?? 1,
  steps: readSteps(lease.rentSteps),
});
/** The same with everything that is charged with it. */
export const rentTerms = (lease: Required<RentRecord> & { rentExtras: unknown }) => ({
  ...baseTerms(lease),
  extras: readExtras(lease.rentExtras),
});

export type LeaseTerms = {
  id: string;
  startDate: Date;
  endDate: Date;
  monthlyRentCents: Cents;
  lateFeeCents: Cents;
  graceDays: number;
  rentDueDay?: number;
  /** Where the rent or its due day changes: each of them in order, the first from the start. */
  steps: readonly RentStep[] | null;
  /** What is charged with the rent, or taken off it, whenever that is. */
  extras: readonly RentExtra[];
  /** What a manager made of rent that is still to come, by the key of its charge. */
  coming?: ReadonlyMap<string, ComingRent> | null;
  status: 'DRAFT' | 'ACTIVE' | 'ENDED' | 'TERMINATED';
  moveOutDate?: Date | null;
  /** What happens at the end date. */
  term: LeaseTermName;
  /** The first day that rent is charged for after the end date, when that isn't the next day. */
  monthlyFrom?: Date | null;
  /** The first rent the app charges, where the lease ran before that without it. */
  chargedFrom?: Date | null;
  /** The days before rent is first due are charged by the day. They are by default, else they are free. */
  prorateFirstMonth?: boolean;
  /** The last month is, where the lease ends partway through it. It is by default, else due in full. */
  prorateLastMonth?: boolean;
};

/** What rent is planned from. The next lease on the home takes over with its first day. */
export type RentSchedule = LeaseTerms & {
  nextStart: Date | null;
  /** The first day that one charges rent for, when it is for the same tenants. */
  nextRent?: Date | null;
};

export type LedgerCharge = {
  id?: string;
  leaseId: string;
  kind: ChargeKindName;
  amountCents: Cents;
  /** What it was before a manager changed it. */
  originalCents?: Cents | null;
  dueDate: Date;
  /** More time to pay it: the last day on which it isn't late. */
  payBy?: Date | null;
  /** The last day that rent is for, when it is not for the whole month. */
  coversThrough?: Date | null;
  description?: string | null;
  /** The payment that the bank took back, where this is the fee for it. */
  returnedPaymentId?: string | null;
  /** What `owedCharges` took off it because it was given back. */
  returnedCents?: Cents;
  /** The return that settled this deposit, or that this was taken off. */
  depositReturnId?: string | null;
};

export type LedgerPayment = {
  id?: string;
  leaseId: string;
  amountCents: Cents;
  /** What a card cost the tenant on top. It isn't rent, so it settles nothing. */
  cardFeeCents?: Cents;
  status: PaymentStatusName;
  paidAt?: Date | null;
  /** When it was given back. Older refunds don't say. */
  refundedAt?: Date | null;
  /** How the landlord gave it back outside the app. */
  refundedWith?: PaidWithName | null;
  refundNumber?: string | null;
  refundNote?: string | null;
  createdAt?: Date;
  providerReference?: string | null;
  /** What a tenant paid with in the app. */
  paymentMethodId?: string | null;
  /** Autopay made it. */
  autopayRunId?: string | null;
  /** Why no money came, see `payments/failures.ts`. */
  failure?: string | null;
  paidWith?: PaidWithName | null;
  /** Of a check or a money order. */
  checkNumber?: string | null;
  /** For managers: a tenant never sees it. */
  note?: string | null;
  /** The day on which the bank took back what a manager had written down. */
  returnedOn?: Date | null;
  /** A manager said how it ended, because the bank never did. */
  answeredByHand?: boolean;
  /** The return that settled a deposit: this was held until then, or it is what was kept of it. */
  depositReturnId?: string | null;
};

export type NewCharge = {
  leaseId: string;
  kind: 'RENT' | 'LATE_FEE';
  amountCents: Cents;
  /** What it would be, where a manager has changed it ahead. */
  originalCents?: Cents;
  dueDate: Date;
  payBy?: Date;
  coversThrough?: Date;
  description: string;
};

// ---------------------------------------------------------------------------------------- money

/** Parses a decimal string, number or Prisma Decimal (2 places) into integer cents without float drift. */
export function toCents(value: { toString(): string } | string | number): Cents {
  const text = typeof value === 'number' ? value.toFixed(2) : value.toString().trim();
  const match = /^(-?)(\d+)(?:\.(\d*))?$/.exec(text);
  if (!match) throw new Error(`Invalid money amount: ${text}`);
  const fraction = (match[3] ?? '').padEnd(3, '0');
  let cents = Number(match[2]) * 100 + Number(fraction.slice(0, 2));
  if (Number(fraction[2]) >= 5) cents += 1;
  return match[1] ? -cents : cents;
}

/** Cents → decimal string with exactly two places, suitable for Prisma Decimal columns. */
export function centsToDecimal(cents: Cents): string {
  assertCents(cents, true);
  const abs = Math.abs(cents);
  return `${cents < 0 ? '-' : ''}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

export function formatUsd(cents: Cents): string {
  const abs = Math.abs(cents);
  const dollars = Math.floor(abs / 100).toLocaleString('en-US');
  const rest = abs % 100 === 0 ? '' : `.${String(abs % 100).padStart(2, '0')}`;
  return `${cents < 0 ? '-' : ''}$${dollars}${rest}`;
}

/** How much of an amount is paid, in whole percent: 100 only once nothing is left. */
export function percentPaid(paidCents: Cents, dueCents: Cents): number {
  if (dueCents <= 0) return 0;
  if (paidCents >= dueCents) return 100;
  return Math.min(99, Math.round((paidCents / dueCents) * 100));
}

export function assertCents(value: number, allowNegative = false): void {
  if (!Number.isSafeInteger(value) || (!allowNegative && value < 0))
    throw new Error('Amount must be a whole number of cents');
}

// ---------------------------------------------------------------------------------------- dates

export function monthKey(date: Date): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function monthStart(key: string): Date {
  const match = /^(\d{4})-(\d{2})$/.exec(key);
  if (!match || Number(match[2]) < 1 || Number(match[2]) > 12) throw new Error('Invalid month');
  return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, 1));
}

export function rentDueDate(key: string, dueDay = 1): Date {
  if (!Number.isInteger(dueDay) || dueDay < 1 || dueDay > 28)
    throw new Error('Rent due day must be between 1 and 28');
  const first = monthStart(key);
  return new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), dueDay));
}

export function addMonths(key: string, count: number): string {
  const start = monthStart(key);
  return monthKey(new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + count, 1)));
}

export function startOfUtcDay(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

const DAY_MS = 86_400_000;
const daysAfter = (date: Date, days: number) => new Date(date.getTime() + days * DAY_MS);
export const dayBefore = (date: Date) => daysAfter(date, -1);
export const dayAfter = (date: Date) => daysAfter(date, 1);
/** Counting both of them. */
export const countDays = (from: Date, until: Date) =>
  Math.round((until.getTime() - from.getTime()) / DAY_MS) + 1;

/** The month of rent that a day is in: from one due day to the day before the next. */
export function rentMonth(day: Date, dueDay = 1): { from: Date; until: Date; days: number } {
  const month = monthKey(day);
  const first = day.getUTCDate() < dueDay ? addMonths(month, -1) : month;
  const from = rentDueDate(first, dueDay);
  const until = dayBefore(rentDueDate(addMonths(first, 1), dueDay));
  return { from, until, days: countDays(from, until) };
}

/** The first of so many days' share of an amount. Half a cent goes to the days after them. */
const shareOf = (cents: Cents, days: number, all: number): Cents =>
  Math.ceil((2 * cents * days - all) / (2 * all));

/**
 * Rent for some days in a row of one month of rent. However that month is divided, also between two
 * leases, the parts add up to its rent.
 */
export function rentForDays(monthlyRentCents: Cents, from: Date, until: Date, dueDay = 1): Cents {
  const month = rentMonth(from, dueDay);
  const through = (days: number) => shareOf(monthlyRentCents, days, month.days);
  const before = countDays(month.from, from) - 1;
  return through(countDays(month.from, until)) - through(before);
}

/** The step that counts on a day, and the days from and until which it does. */
function stepOn({ steps }: Pick<LeaseTerms, 'steps'>, day: Date) {
  if (!steps?.length) return { step: null, from: null, until: null };
  const index = Math.max(
    0,
    steps.findLastIndex(({ from }) => from <= day),
  );
  const next = steps[index + 1];
  return {
    step: steps[index],
    from: index ? steps[index].from : null,
    until: next ? dayBefore(next.from) : null,
  };
}

type DueDays = Pick<LeaseTerms, 'rentDueDay' | 'steps'>;
type BaseRent = Pick<LeaseTerms, 'monthlyRentCents' | 'steps'>;
/** Everything that says what a month costs. */
export type WholeRent = DueDays & BaseRent & Pick<LeaseTerms, 'extras'>;

/** The rent for a whole month without anything else, by what the lease says on that day. */
export const baseRentOn = (lease: BaseRent, day: Date): Cents =>
  stepOn(lease, day).step?.rentCents ?? lease.monthlyRentCents;

/** What is charged with the rent of a month, and what is taken off it. */
export const extrasIn = ({ extras }: Pick<LeaseTerms, 'extras'>, month: string): RentExtra[] =>
  extras.filter(({ from, until }) => (!from || from <= month) && (!until || month <= until));
/** The same for the month that a day is in. */
export const extrasOn = (lease: DueDays & Pick<LeaseTerms, 'extras'>, day: Date): RentExtra[] =>
  lease.extras.length ? extrasIn(lease, monthKey(rentMonthOn(lease, day).from)) : [];

export const extrasCents = (extras: readonly Pick<RentExtra, 'cents'>[]): Cents =>
  extras.reduce((sum, { cents }) => sum + cents, 0);

/** The rent for a whole month with everything that comes with it, by what the lease says on that day. */
export const rentOn = (lease: WholeRent, day: Date): Cents =>
  Math.max(0, baseRentOn(lease, day) + extrasCents(extrasOn(lease, day)));

export type RentChange = { from: Date; rentCents: Cents | null; dueDay: number | null };

/** What changes about the rent of a lease after a day, and when: null for what stays as it was. */
export const rentChanges = ({ steps }: Pick<LeaseTerms, 'steps'>, after: Date): RentChange[] =>
  (steps ?? []).flatMap(({ from, rentCents, dueDay }, index, all) => {
    const before = all[index - 1];
    if (!before || from <= after) return [];
    return {
      from,
      rentCents: rentCents === before.rentCents ? null : rentCents,
      dueDay: dueDay === before.dueDay ? null : dueDay,
    };
  });

/** The first day of each month that something begins with, or isn't charged any more. */
export const extraTurns = (lease: DueDays & Pick<LeaseTerms, 'extras'>): Date[] =>
  lease.extras
    .flatMap(({ from, until }) => [from, until && addMonths(until, 1)])
    .flatMap((month) => (month ? [firstDayIn(lease, month)] : []));

/** The most that a month costs from a day on. */
export function highestRent(lease: WholeRent, day: Date): Cents {
  const turns = extraTurns(lease).filter((turn) => turn > day);
  const days = [day, ...rentChanges(lease, day).map(({ from }) => from), ...turns];
  return Math.max(...days.map((one) => rentOn(lease, one)));
}

/** The day of the month that rent is due on, by what the lease says on that day. */
export const dueDayOn = (lease: DueDays, day: Date): number =>
  stepOn(lease, day).step?.dueDay ?? lease.rentDueDay ?? 1;

/** The month of rent that a day of a lease is in, cut where another due day begins or ends it. */
export function rentMonthOn(lease: DueDays, day: Date): { from: Date; until: Date } {
  const { from, until } = stepOn(lease, day);
  const month = rentMonth(day, dueDayOn(lease, day));
  return {
    from: from && from > month.from ? from : month.from,
    until: until && until < month.until ? until : month.until,
  };
}

/** When a month's rent is due. Null for a month whose rent is all due earlier, as a new due day began. */
export function dueDateIn(lease: DueDays, month: string): Date | null {
  const days = lease.steps?.length ? lease.steps.map(({ dueDay }) => dueDay) : [lease.rentDueDay];
  return (
    days
      .map((day) => rentDueDate(month, day))
      .find((due) => dueDayOn(lease, due) === due.getUTCDate()) ?? null
  );
}

/** Where the due day moves: the first of the days that are charged up to the new one. */
const turnsOf = ({ steps }: Pick<LeaseTerms, 'steps'>): Date[] =>
  (steps ?? [])
    .slice(1)
    .flatMap(({ from, dueDay }) => (from.getUTCDate() === dueDay ? [] : [from]));

/** The first day of rent in a month: the one it is due on, or where the due day moves. */
export const firstDayIn = (lease: DueDays, month: string): Date =>
  [dueDateIn(lease, month), ...turnsOf(lease)]
    .filter((day) => day !== null)
    .filter((day) => monthKey(day) === month)
    .sort((a, b) => a.getTime() - b.getTime())[0] ?? monthStart(month);

/** When a charge is due, and until when it can be paid where that is later. */
export type Timed = Pick<LedgerCharge, 'dueDate' | 'payBy'>;

/** The day that somebody is asked to pay by: the one it is due on, unless they have more time. */
export const dueBy = ({ dueDate, payBy }: Timed): Date =>
  payBy && payBy > dueDate ? payBy : dueDate;

/** The first day by which something of it is to be paid. */
export const firstDueBy = (charges: readonly Timed[]): Date | null =>
  charges.length ? new Date(Math.min(...charges.map((one) => dueBy(one).getTime()))) : null;

/** The last day on which it isn't late: once the days of grace are over, or later with more time. */
export function graceEnd(charge: Timed, graceDays: number): Date {
  const end = new Date(startOfUtcDay(charge.dueDate).getTime() + Math.max(0, graceDays) * DAY_MS);
  return charge.payBy && charge.payBy > end ? charge.payBy : end;
}

/** A charge is past its grace period once the whole grace day has elapsed. */
export function isPastGrace(charge: Timed, graceDays: number, asOf: Date): boolean {
  return startOfUtcDay(asOf).getTime() > graceEnd(charge, graceDays).getTime();
}

/** Rent is overdue once its grace period is over, a late fee at once, anything else a day later. */
export function isOverdue(
  charge: Timed & Pick<LedgerCharge, 'kind'>,
  graceDays: number,
  asOf: Date,
): boolean {
  if (charge.kind === 'LATE_FEE' && !charge.payBy)
    return startOfUtcDay(charge.dueDate) <= startOfUtcDay(asOf);
  return isPastGrace(charge, charge.kind === 'RENT' ? graceDays : 0, asOf);
}

// ---------------------------------------------------------------------------------------- keys

export const rentKey = (leaseId: string, month: string) => `rent:${leaseId}:${month}`;
/** Rent from another day on than the one it is due on every month. */
export const partKey = (leaseId: string, from: Date) =>
  `prorated:${leaseId}:${from.toISOString().slice(0, 10)}`;
export const lateFeeKey = (leaseId: string, month: string) => `late-fee:${leaseId}:${month}`;
export const manualPaymentRef = (key: string) => `manual:${key}`;
/** Of a deposit that was paid before its lease was entered. */
export const HELD = ':held';
export const heldPaymentRef = (leaseId: string) => manualPaymentRef(`${leaseId}${HELD}`);
export const isHeld = ({ providerReference }: { providerReference?: string | null }) =>
  Boolean(providerReference?.endsWith(HELD));
export const refundRef = (paymentId: string, key: string) => `refund:${paymentId}:${key}`;
/** The payment that a part went back of, where this is such a part. */
export const refundedFrom = ({ providerReference }: Pick<LedgerPayment, 'providerReference'>) =>
  /^refund:([^:]+):/.exec(providerReference ?? '')?.[1] ?? null;
/** What was held of a payment until its deposit was settled, once that is a payment of its own. */
export const settledRef = (paymentId: string, returnId: string) =>
  `deposit:${paymentId}:${returnId}`;
/** What was kept of a deposit, on one of the leases it paid for. */
export const KEPT = 'kept:';
export const keptRef = (returnId: string, leaseId: string) => `${KEPT}${returnId}:${leaseId}`;
/** Either of the two: money that was here already, and not sent by anybody. */
export const isFromDeposit = ({ providerReference }: Pick<LedgerPayment, 'providerReference'>) =>
  /^(deposit|kept):/.test(providerReference ?? '');
/** What a manager wrote down. */
export const isManual = ({ providerReference }: Pick<LedgerPayment, 'providerReference'>) =>
  /^manual:/.test(providerReference ?? '');
/** What the provider took, and can give back. */
export const isOnline = ({ providerReference }: Pick<LedgerPayment, 'providerReference'>) =>
  /^(?!(?:manual|refund|deposit|kept):)./.test(providerReference ?? '');

// ---------------------------------------------------------------------------------------- charges

/** A charge as it is stored. */
export const chargeData = (
  organizationId: string,
  charge: Pick<
    LedgerCharge,
    'leaseId' | 'kind' | 'amountCents' | 'originalCents' | 'dueDate' | 'payBy' | 'coversThrough'
  > & { description: string },
) => ({
  organizationId,
  leaseId: charge.leaseId,
  kind: charge.kind,
  amount: centsToDecimal(charge.amountCents),
  originalAmount: charge.originalCents == null ? null : centsToDecimal(charge.originalCents),
  dueDate: charge.dueDate,
  payBy: charge.payBy,
  coversThrough: charge.coversThrough,
  description: charge.description,
});

/**
 * The month a lease first appears in the ledger: its first payment's month or the current month,
 * unless it was entered with the rent to begin with. A deposit can have been paid long before that.
 */
function firstLedgerMonth(
  lease: LeaseTerms,
  payments: LedgerPayment[],
  asOfMonth: string,
  monthsBack: number,
): string {
  const floor = addMonths(asOfMonth, -monthsBack);
  if (lease.chargedFrom) return [monthKey(rentStartsOn(lease)), floor].sort()[1];
  const earliest = payments
    .filter((p) => p.leaseId === lease.id && (p.paidAt ?? p.createdAt) && !isHeld(p))
    .map((p) => monthKey((p.paidAt ?? p.createdAt) as Date))
    .sort()[0];
  const wanted = earliest && earliest < asOfMonth ? earliest : asOfMonth;
  const start = [wanted, floor, monthKey(lease.startDate)].sort().at(-1) as string;
  return start;
}

type Named = Pick<LedgerCharge, 'kind' | 'description'>;

/** The keys above are stored as a description, so nothing that a manager types may look like one. */
export const isReservedDescription = (value: string) =>
  /^(rent|prorated|late-fee|setup):/i.test(value.trim());
/** A manager entered it. Everything else comes from the lease. */
export const isByHand = ({ description }: Pick<Named, 'description'>) =>
  !isReservedDescription(description ?? '');

/** Rent that comes from the lease, unlike what a manager entered by hand. */
export const isLeaseRent = ({ kind, description }: Named) =>
  kind === 'RENT' && /^(rent|prorated):/.test(description ?? '');

/** "2026-12-01" */
export const dayOf = (date: Date) => date.toISOString().slice(0, 10);

/** Everything of a charge that a manager sees and can change. What they save is about this one only. */
export const stampOf = ({
  kind,
  amountCents,
  dueDate,
  payBy,
  description,
}: Named & Timed & Pick<LedgerCharge, 'amountCents'>): string =>
  JSON.stringify([kind, amountCents, dayOf(dueDate), payBy ? dayOf(payBy) : null, description]);

/**
 * The first day a lease charges rent for: not the days before it is first due, where those are free,
 * and nothing from before the app does.
 */
export function rentStartsOn(
  lease: DueDays & Pick<LeaseTerms, 'startDate' | 'prorateFirstMonth' | 'chargedFrom'>,
): Date {
  const { startDate, prorateFirstMonth = true, chargedFrom } = lease;
  const first =
    prorateFirstMonth || startDate.getUTCDate() === dueDayOn(lease, startDate)
      ? startDate
      : daysAfter(rentMonthOn(lease, startDate).until, 1);
  return chargedFrom && chargedFrom > first ? chargedFrom : first;
}

/**
 * The last day of rent for a lease that is over after `last`. Tenants who go on with the next lease pay
 * for each day once, so rent stays on this one until that one charges it, up to the next due day.
 */
function rentEnds(lease: RentSchedule, last: Date): Date {
  const { nextStart, nextRent } = lease;
  if (!nextStart || !nextRent || daysAfter(last, 1) < nextStart) return last;
  const { until } = rentMonthOn(lease, last);
  return nextRent > until ? until : dayBefore(nextRent);
}

/**
 * The last day that rent goes on for without a break from this day on: null while nothing ends it,
 * and undefined when no rent is for this day.
 */
function rentRunsThrough(lease: RentSchedule, day: Date): Date | null | undefined {
  const periods = rentPeriods(lease, lease.nextStart).map(({ from, until }, index, all) => ({
    from,
    until: until && index === all.length - 1 ? rentEnds(lease, until) : until,
  }));
  const index = periods.findIndex(({ from, until }) => from <= day && (!until || day <= until));
  if (index < 0) return undefined;
  const { until } = periods[index];
  const after = periods[index + 1];
  return until && after && after.from <= daysAfter(until, 1) ? after.until : until;
}

/**
 * Rent from a day on, up to the next due day. Where the lease ends before that it is by the day,
 * unless the lease says otherwise and nobody pays for the days after it on their next one. Whoever
 * left before the end date owes all of that month.
 */
export function rentFrom(
  lease: RentSchedule,
  day: Date,
): Pick<NewCharge, 'amountCents' | 'coversThrough'> | null {
  const { status, endDate, prorateLastMonth = true } = lease;
  const through = rentRunsThrough(lease, day);
  if (through === undefined) return null;
  const { until } = rentMonthOn(lease, day);
  const byTheDay = prorateLastMonth || Boolean(lease.nextRent && lease.nextRent <= until);
  const leftEarly = status !== 'ACTIVE' && lastDay(lease) < endDate;
  const inPart = byTheDay && !leftEarly && through && through < until;
  return inPart
    ? { amountCents: priceOf(lease, day, through), coversThrough: through }
    : { amountCents: priceOf(lease, day, until) };
}

/** Rent for some days in a row of one month of rent, by what the lease says on the first of them. */
export const priceOf = (lease: WholeRent, from: Date, until: Date): Cents =>
  rentForDays(rentOn(lease, from), from, until, dueDayOn(lease, from));

/** What a charge for rent is made of. The first is the rent itself, and has no name. */
export type RentPart = { name: string | null; cents: Cents };

/**
 * The rent in a charge, and each thing that is charged with it. None for a charge that is only rent, or
 * comes to something else by now, because somebody changed it or less than that was still open.
 */
export function rentParts(
  lease: WholeRent,
  charge: Pick<
    LedgerCharge,
    'kind' | 'description' | 'dueDate' | 'coversThrough' | 'amountCents' | 'originalCents'
  >,
): RentPart[] {
  const { dueDate, amountCents, originalCents } = charge;
  const extras = isLeaseRent(charge) && originalCents == null ? extrasOn(lease, dueDate) : [];
  // More than all of it can't be taken off.
  if (!extras.length || baseRentOn(lease, dueDate) + extrasCents(extras) < 0) return [];
  const until = charge.coversThrough ?? rentMonthOn(lease, dueDate).until;
  if (priceOf(lease, dueDate, until) !== amountCents) return [];
  const parts = extras.map(({ name, cents }) => ({
    name,
    cents: rentForDays(cents, dueDate, until, dueDayOn(lease, dueDate)),
  }));
  return [{ name: null, cents: amountCents - extrasCents(parts) }, ...parts];
}

/**
 * Rent that comes due in a month, whether it was charged or not. The first days of a lease are part of
 * it, and those before a new due day. `changed` has what a manager made of a charge, by its key.
 */
export function rentDueIn(
  lease: RentSchedule,
  month: string,
  changed?: ReadonlyMap<string, Cents>,
): Cents {
  const first = rentStartsOn(lease);
  if (month < monthKey(first)) return 0;
  const due = dueDateIn(lease, month);
  const days = new Map<string, Date>(due ? [[rentKey(lease.id, month), due]] : []);
  for (const day of [...turnsOf(lease), first])
    if (monthKey(day) === month && day >= first && day.getTime() !== due?.getTime())
      days.set(partKey(lease.id, day), day);
  let cents = 0;
  for (const [key, day] of days) {
    const rent = rentFrom(lease, day);
    if (rent) cents += changed?.get(key) ?? lease.coming?.get(key)?.cents ?? rent.amountCents;
  }
  return cents;
}

/** Rent to come with what a manager made of it ahead. Let go of, it is still a charge, of nothing. */
export function withComing({ coming }: Pick<LeaseTerms, 'coming'>, charge: NewCharge): NewCharge {
  const own = coming?.get(charge.description);
  if (!own) return charge;
  const amountCents = own.cents ?? charge.amountCents;
  return {
    ...charge,
    amountCents,
    ...(amountCents !== charge.amountCents && { originalCents: charge.amountCents }),
    ...(own.payBy && { payBy: own.payBy }),
  };
}

/**
 * Rent of the months from one to another that a running lease has not been charged for yet. A day that
 * is charged for already is not charged again, whatever its charge begins with.
 */
export function missingRent(
  lease: RentSchedule,
  existing: LedgerCharge[],
  first: string,
  last: string,
): NewCharge[] {
  const { id: leaseId, monthlyRentCents, chargedFrom } = lease;
  const isFree = monthlyRentCents <= 0 && !lease.steps && !lease.extras.length;
  if (lease.status !== 'ACTIVE' || isFree) return [];
  assertCents(monthlyRentCents);
  const have = new Set(existing.map((c) => c.description));
  const charged = existing.filter(isLeaseRent);
  /** Up to the first day of that month which is charged already. */
  const openFrom = (day: Date): ReturnType<typeof rentFrom> => {
    const rent = rentFrom(lease, day);
    const { until } = rentMonthOn(lease, day);
    const taken = charged
      .map(({ dueDate }) => dueDate)
      .filter((other) => other > day && other <= until)
      .sort((a, b) => a.getTime() - b.getTime())[0];
    const last = taken && dayBefore(taken);
    if (!rent || !last || (rent.coversThrough && rent.coversThrough <= last)) return rent;
    return { amountCents: priceOf(lease, day, last), coversThrough: last };
  };
  const out: NewCharge[] = [];
  const add = (description: string, dueDate: Date, atMost?: Cents) => {
    const rent = have.has(description) ? null : openFrom(dueDate);
    const amountCents = Math.min(rent?.amountCents ?? 0, atMost ?? rentOn(lease, dueDate));
    // A month that nobody pays for, because all of it is taken off, is on the ledger too: as settled.
    const isTakenOff =
      rent && atMost === undefined && !amountCents && baseRentOn(lease, dueDate) > 0;
    if (amountCents > 0 || isTakenOff)
      out.push({ leaseId, kind: 'RENT', ...rent, amountCents, dueDate, description });
  };
  const isCharged = (day: Date) => !chargedFrom || day >= chargedFrom;
  for (let month = first; month <= last; month = addMonths(month, 1)) {
    const due = dueDateIn(lease, month);
    if (due && isCharged(due)) add(rentKey(leaseId, month), due);
  }
  for (const day of turnsOf(lease))
    if (monthKey(day) >= first && monthKey(day) <= last && isCharged(day))
      add(partKey(leaseId, day), day);
  // The rest of a month that was charged only in part, where the lease goes on after all.
  for (const { coversThrough } of charged) {
    if (!coversThrough) continue;
    const next = daysAfter(coversThrough, 1);
    const month = rentMonthOn(lease, next);
    if (next <= month.from || monthKey(next) > last) continue;
    const already = charged
      .filter(({ dueDate }) => dueDate >= month.from && dueDate <= month.until)
      .reduce((sum, { amountCents }) => sum + amountCents, 0);
    add(partKey(leaseId, next), next, rentOn(lease, next) - already);
  }
  return out
    .map((charge) => withComing(lease, charge))
    .sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime());
}

/**
 * Monthly rent charges that should exist for a lease up to asOf but do not yet. Calling it again
 * with the created charges included returns an empty list.
 */
export function planRentCharges(
  lease: RentSchedule,
  existing: LedgerCharge[],
  payments: LedgerPayment[],
  asOf: Date,
  monthsBack = 12,
): NewCharge[] {
  const last = monthKey(asOf);
  return missingRent(lease, existing, firstLedgerMonth(lease, payments, last, monthsBack), last);
}

/** Money on its way counts as paid: nobody is asked twice for what they have just sent. */
export const onItsWay = <T extends Pick<LedgerPayment, 'status'>>(payments: T[]): T[] =>
  payments.map((payment) =>
    payment.status === 'PENDING' ? { ...payment, status: 'SUCCEEDED' } : payment,
  );

/** How long a bank can take. After that, no answer is going to come by itself. */
const BANK_DAYS = 7;
export const isUnanswered = (
  { status, createdAt }: Pick<LedgerPayment, 'status' | 'createdAt'>,
  now: Date,
): boolean => status === 'PENDING' && !!createdAt && daysAfter(createdAt, BANK_DAYS) <= now;

export type RentToChange = {
  /** Unpaid, and for after the last day. */
  gone: LedgerCharge[];
  /** For a month that the lease runs through only in part by now. */
  cut: { charge: LedgerCharge; amountCents: Cents; coversThrough: Date }[];
  /** Paid, also in part, for days after the last one. It stays. */
  paid: LedgerCharge[];
};

/**
 * What to change about rent that a lease has been charged already, once it is known when it ends. What
 * somebody has paid stays on it. With `from`, only rent for that day or later is looked at.
 */
export function rentToChange(
  lease: RentSchedule,
  charges: LedgerCharge[],
  payments: LedgerPayment[],
  from?: Date,
): RentToChange {
  const change: RentToChange = { gone: [], cut: [], paid: [] };
  for (const { charge, paidCents } of computeBalance(charges, onItsWay(payments)).allocations) {
    // Waived rent asks nobody for anything, and has to be known if the lease goes on after all.
    if (!isLeaseRent(charge) || !charge.amountCents) continue;
    const until = charge.coversThrough ?? rentMonthOn(lease, charge.dueDate).until;
    if (from && until < from) continue;
    const rent = rentFrom(lease, charge.dueDate);
    if (!rent) {
      (paidCents > 0 ? change.paid : change.gone).push(charge);
      continue;
    }
    const { coversThrough } = rent;
    if (!coversThrough || coversThrough >= until) continue;
    if (paidCents > rent.amountCents) change.paid.push(charge);
    const amountCents = Math.max(rent.amountCents, paidCents);
    if (amountCents < charge.amountCents) change.cut.push({ charge, amountCents, coversThrough });
  }
  return change;
}

/** Longer than any lease runs. */
const EVERY_MONTH = 1200;

/**
 * What a payment made on that day does to where a running lease's ledger starts, which is the month
 * of its first payment: the rent it adds, and whether it is too early for that. Rent only goes so far
 * back, and money from before then would find no rent to pay, and be credit.
 */
export function ledgerReach(
  lease: RentSchedule,
  existing: LedgerCharge[],
  payments: LedgerPayment[],
  paidAt: Date,
  asOf: Date,
): { added: NewCharge[]; tooEarly: boolean; from: string | null } {
  const paid: LedgerPayment = { leaseId: lease.id, amountCents: 0, status: 'SUCCEEDED', paidAt };
  const plan = (all: LedgerPayment[], monthsBack?: number) =>
    planRentCharges(lease, existing, all, asOf, monthsBack);
  const missing = (all: LedgerPayment[]) => plan(all, EVERY_MONTH).length - plan(all).length;
  const anyway = new Set(plan(payments).map(({ description }) => description));
  const planned = plan([...payments, paid]);
  const months = [...existing.filter(isLeaseRent), ...planned].map(({ dueDate }) =>
    monthKey(dueDate),
  );
  return {
    added: planned.filter(({ description }) => !anyway.has(description)),
    tooEarly: missing([...payments, paid]) > missing(payments),
    from: months.sort()[0] ?? null,
  };
}

// ---------------------------------------------------------------------------------------- balances

/** A deposit can go back this many days before the last day, or before the move-out is recorded. */
export const DEPOSIT_BACK_DAYS = 30;

/** Nothing is owed on a deposit once it is settled, also where some of it was never paid. */
export const isSettled = ({
  kind,
  depositReturnId,
}: Pick<LedgerCharge, 'kind' | 'depositReturnId'>) =>
  kind === 'DEPOSIT' && Boolean(depositReturnId);

type EndedLease = DueDays &
  Pick<
    LeaseTerms,
    'status' | 'startDate' | 'endDate' | 'moveOutDate' | 'term' | 'prorateLastMonth'
  >;

/** What a charge has for the days after they left. Before the end date that month is owed in full. */
function rentAfterLeaving(
  lease: EndedLease,
  { dueDate, coversThrough, amountCents }: Pick<LedgerCharge, 'dueDate' | 'coversThrough' | 'amountCents'>,
): Cents {
  const last = lastDay(lease);
  if (last < lease.endDate || lease.prorateLastMonth === false) return 0;
  const until = coversThrough ?? rentMonthOn(lease, dueDate).until;
  if (last >= until) return 0;
  return amountCents - shareOf(amountCents, countDays(dueDate, last), countDays(dueDate, until));
}

/**
 * The charges a lease still answers for: all of them while it runs. Once it is over, a balance on it
 * is a debt someone is asked to pay, so what nobody owes is left out:
 * - everything the lease charges, if it was over before it began or on the day it did;
 * - its rent for after its last day, which may already have been charged. One that went on from month to
 *   month until the next lease has no such rent: that lease has been charged for it;
 * - what was given back at the end. A refund leaves its charge unpaid. It is the deposit first, and
 *   then rent for the rest of the month in which they left. What went back while the lease ran was a
 *   payment, like one that was made twice, and the deposit is still there.
 * What a manager added by hand is owed all the same, whenever it is due.
 */
export function owedCharges<
  T extends Pick<
    LedgerCharge,
    'id' | 'kind' | 'dueDate' | 'coversThrough' | 'amountCents' | 'description' | 'depositReturnId'
  >,
>(
  lease: EndedLease,
  charges: T[],
  payments: Pick<
    LedgerPayment,
    'status' | 'amountCents' | 'paidAt' | 'refundedAt' | 'depositReturnId'
  >[],
): (T & Pick<LedgerCharge, 'returnedCents'>)[] {
  if (lease.status !== 'ENDED' && lease.status !== 'TERMINATED') return charges;
  const last = startOfUtcDay(lastDay(lease));
  if (last <= startOfUtcDay(lease.startDate)) return charges.filter(isByHand);
  const since = last.getTime() - DEPOSIT_BACK_DAYS * DAY_MS;
  // Nobody is asked for money because an old refund doesn't say when it was.
  const returns = payments.filter(
    (p) =>
      p.status === 'REFUNDED' &&
      // What was held is off its deposit already, as a whole.
      !p.depositReturnId &&
      (p.refundedAt?.getTime() ?? since) >= since,
  );
  const total = (some: Pick<LedgerPayment, 'amountCents'>[]) =>
    some.reduce((sum, { amountCents }) => sum + amountCents, 0);
  // Until a deposit was settled, what went back was that deposit. After it, it is something else.
  const settledAt = payments.flatMap(({ depositReturnId, refundedAt, paidAt }) =>
    depositReturnId ? ((refundedAt ?? paidAt)?.getTime() ?? []) : [],
  );
  const before = returns.filter(
    ({ refundedAt }) =>
      !refundedAt || !settledAt.length || refundedAt.getTime() <= Math.max(...settledAt),
  );
  let givenBack = total(returns) - Math.min(total(before), total(charges.filter(isSettled)));
  const taken = goesOn(lease) && !lease.moveOutDate;
  const owed = charges.filter(
    (charge) => !isLeaseRent(charge) || taken || startOfUtcDay(charge.dueDate) <= last,
  );
  const returned = new Map<T, Cents>();
  // Of two deposits always the same one, in whatever order they were read.
  const inOrder = [...owed].sort(compareCharges);
  const giveBack = (some: (charge: T) => boolean, upTo: (charge: T) => Cents) => {
    for (const charge of inOrder.filter(some)) {
      const cents = Math.min(givenBack, upTo(charge));
      if (cents > 0) returned.set(charge, cents);
      givenBack -= cents;
    }
  };
  giveBack(
    (charge) => charge.kind === 'DEPOSIT' && !isSettled(charge),
    ({ amountCents }) => amountCents,
  );
  if (!taken) giveBack(isLeaseRent, (charge) => rentAfterLeaving(lease, charge));
  return owed.map((charge) => {
    const returnedCents = isSettled(charge) ? charge.amountCents : returned.get(charge);
    return returnedCents
      ? { ...charge, amountCents: charge.amountCents - returnedCents, returnedCents }
      : charge;
  });
}

/** What is owed on a lease by now. */
export const owedCents = (
  lease: Parameters<typeof owedCharges>[0],
  charges: LedgerCharge[],
  payments: LedgerPayment[],
  asOf: Date,
): Cents => computeBalance(owedCharges(lease, charges, payments), payments, asOf).outstandingCents;

/** Whether money is to be expected on a lease: while it runs, and afterwards while it is owed. */
export const takesPayment = (status: LeaseTerms['status'], balanceCents: Cents) =>
  status === 'ACTIVE' || (status !== 'DRAFT' && balanceCents > 0);

export type ChargeAllocation = {
  charge: LedgerCharge;
  paidCents: Cents;
  outstandingCents: Cents;
};

export type LeaseBalance = {
  chargedCents: Cents;
  paidCents: Cents;
  outstandingCents: Cents;
  /** Payments received beyond all charges; applied to the next charge that appears. */
  creditCents: Cents;
  pendingCents: Cents;
  allocations: ChargeAllocation[];
};

const kindOrder: Record<ChargeKindName, number> = { RENT: 0, DEPOSIT: 1, LATE_FEE: 2, OTHER: 3 };

type Due = Pick<LedgerCharge, 'id' | 'kind' | 'dueDate' | 'amountCents' | 'description'>;
type Money = Pick<LedgerPayment, 'id' | 'status' | 'amountCents' | 'paidAt' | 'createdAt'>;

/** The order that charges come due in, and what comes first of those due on one day. */
export const compareCharges = (a: Due, b: Due): number =>
  a.dueDate.getTime() - b.dueDate.getTime() ||
  kindOrder[a.kind] - kindOrder[b.kind] ||
  (a.description ?? '').localeCompare(b.description ?? '') ||
  (a.id ?? '').localeCompare(b.id ?? '');

/** When money came in. What is on its way counts from when it was sent. */
export const cameAt = ({ paidAt, createdAt }: Money) => (paidAt ?? createdAt)?.getTime() ?? 0;

export function settledCents(payments: LedgerPayment[]): Cents {
  return payments.reduce((sum, p) => (p.status === 'SUCCEEDED' ? sum + p.amountCents : sum), 0);
}

/** Rent that is paid this many days ahead goes to that rent, whatever else is open. */
export const EARLY_DAYS = 10;

type Open<C> = { charge: C; at: number; left: Cents };
const left = (open: Open<unknown>[]) => open.reduce((sum, one) => sum + one.left, 0);

/** What a payment pays for, one after the other. */
function inTurn<C extends Due>(all: Open<C>[], at: number, cents: Cents): Open<C>[] {
  const open = all.filter((one) => one.left > 0);
  const due = open.filter((one) => one.at <= at);
  const ahead = open.filter((one) => one.at > at);
  const rent = due.filter(({ charge }) => charge.kind === 'RENT');
  const deposits = due.filter(({ charge }) => charge.kind === 'DEPOSIT');
  const fees = due.filter(({ charge }) => charge.kind === 'LATE_FEE' || charge.kind === 'OTHER');
  const spare = cents - left(rent);
  const next = ahead.findIndex(({ charge }) => charge.kind === 'RENT');
  if (next < 0 || spare === left(deposits) + left(fees))
    return [...rent, ...deposits, ...fees, ...ahead];
  const [until, later] = [ahead.slice(0, next + 1), ahead.slice(next + 1)];
  if (spare >= left(deposits) + left(until))
    return [...rent, ...deposits, ...until, ...fees, ...later];
  if (ahead[next].at - at > EARLY_DAYS * DAY_MS) return [...rent, ...deposits, ...fees, ...ahead];
  const between = ahead.slice(0, next);
  return [...rent, ahead[next], ...deposits, ...fees, ...between, ...later];
}

/**
 * Which payments pay for what. Each of them, as it comes in, goes to rent that is due, the oldest first,
 * then to deposits, then to fees, and then to whatever comes due next. The next rent is before all of
 * these in the last days ahead of it, and before the fees where the money is enough for it. Only a
 * payment of exactly what is open besides the rent is for that.
 *
 * So a fee that nobody paid never makes a later rent short, and one that was paid stays paid. With
 * `asOf`, what is not due by then only gets what is left of all the payments.
 */
export function settle<C extends Due, P extends Money>(
  charges: readonly C[],
  payments: readonly P[],
  asOf?: Date,
): Map<C, { payment: P; cents: Cents }[]> {
  const settled = new Map<C, { payment: P; cents: Cents }[]>();
  const open = [...charges].sort(compareCharges).map((charge): Open<C> => {
    assertCents(charge.amountCents);
    settled.set(charge, []);
    return { charge, at: charge.dueDate.getTime(), left: charge.amountCents };
  });
  const until = asOf?.getTime() ?? Infinity;
  const due = open.filter(({ at }) => at <= until);
  const money = payments
    .filter(({ status, amountCents }) => status === 'SUCCEEDED' && amountCents > 0)
    .map((payment) => ({ payment, at: cameAt(payment), cents: payment.amountCents }))
    .sort(
      (a, b) =>
        a.at - b.at ||
        (a.payment.createdAt?.getTime() ?? 0) - (b.payment.createdAt?.getTime() ?? 0) ||
        (a.payment.id ?? '').localeCompare(b.payment.id ?? ''),
    );
  const pay = (from: (typeof money)[number], turns: Open<C>[]) => {
    for (const turn of turns) {
      const cents = Math.min(from.cents, turn.left);
      if (cents <= 0) continue;
      settled.get(turn.charge)!.push({ payment: from.payment, cents });
      from.cents -= cents;
      turn.left -= cents;
    }
  };
  for (const one of money) pay(one, inTurn(due, one.at, one.cents));
  const later = open.filter(({ at }) => at > until);
  for (const one of money) pay(one, later);
  return settled;
}

/** What each charge still owes, in the order they came due. */
export function computeBalance(
  charges: LedgerCharge[],
  payments: LedgerPayment[],
  asOf?: Date,
): LeaseBalance {
  const due = charges.filter(({ dueDate }) => !asOf || dueDate <= asOf);
  const allocations = [...settle(due, payments)].map(([charge, parts]) => {
    const paidCents = parts.reduce((sum, { cents }) => sum + cents, 0);
    return { charge, paidCents, outstandingCents: charge.amountCents - paidCents };
  });
  const chargedCents = due.reduce((sum, c) => sum + c.amountCents, 0);
  const paidCents = allocations.reduce((sum, allocation) => sum + allocation.paidCents, 0);
  return {
    chargedCents,
    paidCents,
    outstandingCents: chargedCents - paidCents,
    creditCents: settledCents(payments) - paidCents,
    pendingCents: payments.reduce((s, p) => (p.status === 'PENDING' ? s + p.amountCents : s), 0),
    allocations,
  };
}

// ---------------------------------------------------------------------------------------- rent roll

/** What makes a lease late, and by how much: rent past its grace period and late fees, unpaid. */
export const lateRentCents = (
  allocations: ChargeAllocation[],
  graceDays: number,
  asOf: Date,
): Cents =>
  allocations.reduce(
    (sum, { charge, outstandingCents }) =>
      (charge.kind === 'RENT' || charge.kind === 'LATE_FEE') && isOverdue(charge, graceDays, asOf)
        ? sum + outstandingCents
        : sum,
    0,
  );

export type RentStatus = 'PAID' | 'PENDING' | 'LATE';

/** A month's rent. In the month a lease starts, that can be the days before the first due day. */
export const monthRent = (leaseId: string, month: string, charges: LedgerCharge[]) =>
  charges.filter(
    ({ description }) =>
      description === rentKey(leaseId, month) ||
      description?.startsWith(`prorated:${leaseId}:${month}-`),
  );

/**
 * Status of one month's rent for a lease, as shown on the rent roll. While an earlier month is late,
 * this one is too: also where a manager let go of its own rent. Nobody is late with rent that is on
 * its way from their bank.
 */
export function rentStatus(input: {
  lease: Pick<LeaseTerms, 'id' | 'graceDays'>;
  month: string;
  charges: LedgerCharge[];
  payments: LedgerPayment[];
  asOf: Date;
}): { status: RentStatus; outstandingCents: Cents } {
  const { lease, month, charges, payments, asOf } = input;
  const end = monthStart(addMonths(month, 1));
  const openRent = (counted: LedgerPayment[]) =>
    computeBalance(charges, counted).allocations.filter(
      ({ charge, outstandingCents: cents }) =>
        cents > 0 && charge.kind === 'RENT' && charge.dueDate < end,
    );
  const rent = monthRent(lease.id, month, charges);
  const open = openRent(payments);
  const outstandingCents = open
    .filter((a) => rent.includes(a.charge))
    .reduce((sum, a) => sum + a.outstandingCents, 0);
  if (rent.length && !open.length) return { status: 'PAID', outstandingCents };
  const late =
    monthStart(month) <= asOf &&
    openRent(onItsWay(payments)).some(({ charge }) => isPastGrace(charge, lease.graceDays, asOf));
  return { status: late ? 'LATE' : 'PENDING', outstandingCents };
}

// ---------------------------------------------------------------------------------------- refunds

export type RefundPlan =
  | { kind: 'noop'; reason: 'already-refunded' }
  | { kind: 'full'; paymentId: string; refundCents: Cents }
  | {
      kind: 'partial';
      paymentId: string;
      refundCents: Cents;
      remainingCents: Cents;
      refundReference: string;
    };

/**
 * Plans a refund so total money stays auditable: a full refund flips the payment to REFUNDED; a
 * partial refund shrinks the original SUCCEEDED row and records the refunded amount as its own
 * REFUNDED row, so SUCCEEDED + REFUNDED always sums to what was originally received.
 * Payment.amount must stay positive, so refunds are never stored as negative rows.
 */
export function planRefund(
  payment: { id: string; amountCents: Cents; status: PaymentStatusName },
  amountCents: Cents | undefined,
  idempotencyKey: string,
): RefundPlan {
  if (payment.status === 'REFUNDED') return { kind: 'noop', reason: 'already-refunded' };
  if (payment.status !== 'SUCCEEDED') throw new Error('Only a settled payment can be refunded');
  const refund = amountCents ?? payment.amountCents;
  assertCents(refund);
  if (refund <= 0 || refund > payment.amountCents)
    throw new Error('Refund must be between 1 cent and the payment amount');
  if (refund === payment.amountCents)
    return { kind: 'full', paymentId: payment.id, refundCents: refund };
  return {
    kind: 'partial',
    paymentId: payment.id,
    refundCents: refund,
    remainingCents: payment.amountCents - refund,
    refundReference: refundRef(payment.id, idempotencyKey),
  };
}

// ---------------------------------------------------------------------------------------- payouts

/** Money that went to an owner, and what was kept of it for a fee or for costs. */
export type PaidOut = { id: string; amountCents: Cents; keptCents: Cents; status: string };

export type PayoutPlan = {
  propertyId: string;
  month: string;
  collectedCents: Cents;
  paidOutCents: Cents;
  keptCents: Cents;
  /** Amount still to send to the owner. */
  readyCents: Cents;
  /** Stable key: re-running the same state sends nothing new; new money yields a new key. */
  idempotencyKey: string;
};

/**
 * Owner payout owed for a property in a month: rent collected (net of refunds) and whatever else came
 * in, minus what was sent or kept of it.
 */
export function planOwnerPayout(input: {
  propertyId: string;
  month: string;
  payments: LedgerPayment[];
  /** What came in besides the rent. */
  otherIncomeCents?: Cents;
  /** Those of this property and month, the latest at the end. */
  payouts: PaidOut[];
}): PayoutPlan {
  const { propertyId, month, payouts } = input;
  const collectedCents = input.payments
    .filter((p) => p.status === 'SUCCEEDED' && p.paidAt && monthKey(p.paidAt) === month)
    .reduce((sum, p) => sum + p.amountCents, input.otherIncomeCents ?? 0);
  const arrived = payouts.filter(({ status }) => status !== 'failed');
  const paidOutCents = arrived.reduce((sum, { amountCents }) => sum + amountCents, 0);
  const keptCents = arrived.reduce((sum, { keptCents: kept }) => sum + kept, 0);
  // The same money is sent again after a payout that failed, or that somebody put right.
  const after = payouts.length ? `:after-${payouts[payouts.length - 1].id}` : '';
  return {
    propertyId,
    month,
    collectedCents,
    paidOutCents,
    keptCents,
    readyCents: Math.max(0, collectedCents - paidOutCents - keptCents),
    idempotencyKey: `payout:${propertyId}:${month}:to-${collectedCents}${after}`,
  };
}
