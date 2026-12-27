import {
  computeBalance,
  dueBy,
  firstDueBy,
  isLeaseRent,
  missingRent,
  monthKey,
  onItsWay,
  rentOn,
  settle,
  startOfUtcDay,
  type Cents,
  type LedgerCharge,
  type LedgerPayment,
  type RentSchedule,
} from '@/lib/ledger/core';

/**
 * What autopay takes for a lease, and on which day. It pays the rent that is open then, never more than
 * one month of it, and never more than the tenant has agreed to. There is one try for the rent of each
 * due day, and where they have more time to pay it, that is on the last day. What came due before it was
 * switched on stays with the tenant, and so do deposits and fees.
 */

/** How many days before the rent is due it can be. */
export const DAYS_BEFORE = [0, 1, 3, 5] as const;
/** What the server was not there for is made up for, up to so many days after the rent was due. */
export const MAKE_UP_DAYS = 5;
/** What it was too late for is told to the tenant, up to so many days after that. */
const TOLD_DAYS = 14;

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
export const daysAfter = (date: Date, days: number) => new Date(date.getTime() + days * DAY_MS);

/** When a day has begun in every state, Hawaii too: nobody's money is taken a day early. */
export const beginsAt = (day: Date): Date => new Date(day.getTime() + 10 * HOUR_MS);
/** The last day for which that is so. */
export const dayEverywhere = (now: Date): Date =>
  startOfUtcDay(new Date(now.getTime() - 10 * HOUR_MS));

export type AutopayRule = {
  id: string;
  tenantId: string;
  /** When it was switched on. */
  since: Date;
  daysBefore: number;
  /** Their part of a whole month's rent. Null: all but the parts that others pay by autopay. */
  shareCents: Cents | null;
  /** The most it takes at once. */
  upToCents: Cents;
  /** The due days it has had its try for. */
  done: ReadonlySet<number>;
};

export type AutopayTurn = {
  autopayId: string;
  tenantId: string;
  leaseId: string;
  /** When the rent is due, until when they can pay it, and when autopay takes it. */
  dueDate: Date;
  by: Date;
  on: Date;
  cents: Cents;
  /** What it would take if they had agreed to that much. */
  wantedCents: Cents;
  /** That rent, and what was open of it before this. */
  rentCents: Cents;
  openCents: Cents;
  /** What is still open of the rent due by then, after everybody's autopay. */
  leftCents: Cents;
};

export type AutopayLedger = {
  terms: RentSchedule;
  charges: LedgerCharge[];
  payments: LedgerPayment[];
};

/** Somebody's part of a month's rent, and of what is less than one: the first days of a lease, say. */
export const partOf = (shareCents: Cents, rentCents: Cents, monthlyRentCents: Cents): Cents =>
  rentCents < monthlyRentCents
    ? Math.ceil((shareCents * rentCents) / monthlyRentCents)
    : shareCents;

/** The turns of everybody who has autopay on for a lease, by the day the rent is due. */
export function planAutopay(
  { terms, charges, payments }: AutopayLedger,
  rules: readonly AutopayRule[],
  { now, until }: { now: Date; until: Date },
): AutopayTurn[] {
  if (!rules.length) return [];
  const today = dayEverywhere(now);
  const from = daysAfter(today, -TOLD_DAYS);
  const all = [...charges, ...missingRent(terms, charges, monthKey(today), monthKey(until))];
  const rents = all.filter(
    (charge) =>
      isLeaseRent(charge) &&
      charge.amountCents > 0 &&
      dueBy(charge) >= from &&
      charge.dueDate <= until &&
      // They have said when they leave.
      !(terms.moveOutDate && charge.dueDate > terms.moveOutDate),
  );
  const paid = onItsWay(payments);
  const turns: AutopayTurn[] = [];
  const byDay = [...Map.groupBy(rents, ({ dueDate }) => dueDate.getTime())];
  for (const [at, due] of byDay.sort(([a], [b]) => a - b)) {
    const dueDate = new Date(at);
    const by = firstDueBy(due)!;
    const rentCents = due.reduce((sum, { amountCents }) => sum + amountCents, 0);
    const openCents = () =>
      computeBalance(all, paid).allocations.reduce(
        (sum, { charge, outstandingCents }) =>
          charge.kind === 'RENT' && charge.dueDate <= dueDate ? sum + outstandingCents : sum,
        0,
      );
    const agreed = rules
      .filter(({ since }) => dueDate >= dayEverywhere(since))
      .map((rule) => ({
        rule,
        on: by > dueDate ? by : daysAfter(dueDate, -rule.daysBefore),
        partCents:
          rule.shareCents === null
            ? null
            : partOf(rule.shareCents, rentCents, rentOn(terms, dueDate)),
      }));
    // A part that could not be taken stays with whoever it belongs to.
    const restCents = agreed.reduce((rest, { partCents }) => rest - (partCents ?? 0), rentCents);
    const order = agreed
      .filter(({ rule }) => !rule.done.has(at))
      // Whoever pays the rest comes after those with a part, on the same day.
      .sort(
        (a, b) =>
          a.on.getTime() - b.on.getTime() ||
          Number(a.partCents === null) - Number(b.partCents === null) ||
          a.rule.id.localeCompare(b.rule.id),
      );
    let toCome = order.reduce((sum, { partCents }) => sum + (partCents ?? 0), 0);
    const own: AutopayTurn[] = [];
    for (const { rule, on, partCents } of order) {
      toCome -= partCents ?? 0;
      const monthCents = Math.min(rentCents, openCents());
      const wantedCents =
        partCents === null
          ? Math.max(0, Math.min(monthCents - toCome, restCents))
          : Math.min(partCents, monthCents);
      const cents = Math.min(wantedCents, rule.upToCents);
      // Ahead of the due day, a deposit or fee of just that amount would get it. Then it can wait.
      const day = on < dueDate && !paysRent(all, paid, cents, on) ? dueDate : on;
      if (cents > 0) paid.push(payment(terms.id, cents, day));
      own.push({
        autopayId: rule.id,
        tenantId: rule.tenantId,
        leaseId: terms.id,
        dueDate,
        by,
        on: day,
        cents,
        wantedCents,
        rentCents,
        openCents: monthCents,
        leftCents: 0,
      });
    }
    if (!own.length) continue;
    const leftCents = openCents();
    turns.push(...own.map((turn) => ({ ...turn, leftCents })));
  }
  return turns;
}

/** What is going to be paid, as money that is on its way: nobody is asked for it. */
export const asPayments = (
  turns: readonly Pick<AutopayTurn, 'leaseId' | 'cents' | 'on'>[],
): LedgerPayment[] =>
  turns
    .filter(({ cents }) => cents > 0)
    .map(({ leaseId, cents, on }) => ({
      leaseId,
      amountCents: cents,
      status: 'PENDING',
      paidAt: null,
      createdAt: on,
    }));

const payment = (leaseId: string, amountCents: Cents, paidAt: Date): LedgerPayment => ({
  leaseId,
  amountCents,
  status: 'SUCCEEDED',
  paidAt,
});

/** Whether all of a payment on that day would go to rent. */
function paysRent(charges: LedgerCharge[], paid: LedgerPayment[], cents: Cents, on: Date): boolean {
  const own = payment(charges[0].leaseId, cents, on);
  let rentCents = 0;
  for (const [{ kind }, parts] of settle(charges, [...paid, own]))
    if (kind === 'RENT')
      for (const part of parts) if (part.payment === own) rentCents += part.cents;
  return rentCents === cents;
}

/** The next of these that takes anything. */
export const nextTurn = (turns: readonly AutopayTurn[]): AutopayTurn | null =>
  turns
    .filter(({ cents }) => cents > 0)
    .sort(
      (a, b) => a.on.getTime() - b.on.getTime() || a.dueDate.getTime() - b.dueDate.getTime(),
    )[0] ?? null;

/** The day that a tenant reads: it is done during the day, today for what was to be done by now. */
export const takenOn = ({ on }: Pick<AutopayTurn, 'on'>, now: Date): Date => {
  const today = startOfUtcDay(now);
  return on > today ? on : today;
};
