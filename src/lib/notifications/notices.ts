import { asPayments, type AutopayTurn } from '@/lib/autopay/plan';
import { endsWithin, type LeaseTermName } from '@/lib/leases/current';
import {
  computeBalance,
  dueBy,
  graceEnd,
  isLeaseRent,
  isOverdue,
  lateFeeKey,
  onItsWay,
  planRentCharges,
  startOfUtcDay,
  type ChargeAllocation,
  type Cents,
  type LeaseTerms,
  type LedgerCharge,
  type LedgerPayment,
  type RentSchedule,
} from '@/lib/ledger/core';
import { feeAhead, monthOf, type FeeLease } from '@/lib/ledger/late-fees';
import { LATE_NEWS_DAYS, LEASE_END_DAYS, RENT_DUE_DAYS } from './kinds';
import { validEmail } from './reminder-content';

/**
 * Who gets an email without anybody pressing a button, what about, and since when. These rules
 * neither read the database nor the clock. `run.ts` does, and sends.
 */

const DAY = 86_400_000;
/** The start of the day so many days after `date`. */
const daysAfter = (date: Date, days: number) =>
  new Date(startOfUtcDay(date).getTime() + days * DAY);

export type NoticeTenant = {
  name: string;
  email: string | null;
  /** Payment reminders by email. An applicant who became a tenant starts without them. */
  emailRemindersEnabled: boolean;
  user?: {
    email: string;
    emailNotificationsEnabled: boolean;
    passwordHash: string | null;
  } | null;
};
export type NoticeRecipient = {
  name: string;
  email: string;
  /** They can sign in, so a button is of use to them. */
  login: boolean;
};

/** One email per address, and none to an address that somebody turned them off for. */
export function noticeRecipients(
  tenants: readonly NoticeTenant[],
  { rent = false } = {},
): NoticeRecipient[] {
  const found = new Map<string, NoticeRecipient>();
  const off = new Set<string>();
  for (const { name, user, emailRemindersEnabled, ...tenant } of tenants) {
    const email = (tenant.email || user?.email || '').trim().toLowerCase();
    if (!validEmail(email)) continue;
    // Of two people with one address, it is for the one who can sign in with it.
    const login = Boolean(user?.passwordHash);
    if (user?.emailNotificationsEnabled === false || (rent && !emailRemindersEnabled))
      off.add(email);
    if (!found.has(email) || (login && !found.get(email)!.login))
      found.set(email, { name, email, login });
  }
  return [...found.values()].filter(({ email }) => !off.has(email));
}

type StoredCharge = LedgerCharge & { id: string; createdAt: Date };
export type NoticeLedger = {
  terms: RentSchedule;
  charges: StoredCharge[];
  payments: LedgerPayment[];
  /** The lease once more, where the app adds its late fees by itself. */
  fees?: FeeLease | null;
};
export type RentNotice = {
  /** What the email is remembered by, so that it goes out once. */
  key: string;
  /** When the rent is due, which says what month it is for. */
  due: Date;
  /** The day they are asked to pay it by: the same, unless they have more time. */
  by: Date;
  cents: Cents;
  /** Something besides this rent, and the late fee for it, is part of what is to pay. */
  more: boolean;
};

const unpaid = (charges: LedgerCharge[], payments: LedgerPayment[], asOf: Date) =>
  computeBalance(charges, onItsWay(payments), asOf).allocations.filter(
    ({ outstandingCents }) => outstandingCents > 0,
  );
const total = (allocations: ChargeAllocation[]) =>
  allocations.reduce((sum, { outstandingCents }) => sum + outstandingCents, 0);
/** Whoever has said when they leave is not written to about rent for after that day. */
const askedFor = ({ moveOutDate }: LeaseTerms, charges: LedgerCharge[]) =>
  moveOutDate
    ? charges.filter((charge) => !isLeaseRent(charge) || charge.dueDate <= moveOutDate)
    : charges;
/** The same rent is news again once there is more time to pay it. */
const keyOf = (name: string, { payBy }: LedgerCharge) =>
  payBy ? `${name}:${payBy.toISOString().slice(0, 10)}` : name;

/**
 * Rent that is due today or in the next days, with whatever else is due on that day. What autopay is
 * going to pay for that day is left out of it: that can be all there is.
 */
export function rentDueSoon(
  { terms, charges, payments, fees }: NoticeLedger,
  now: Date,
  autopay: readonly AutopayTurn[] = [],
): (RentNotice & { autopayCents?: Cents; fee?: { cents: Cents; after: Date } }) | null {
  const until = daysAfter(now, RENT_DUE_DAYS);
  // The ledger adds a month's rent when the month begins. That is too late to announce it.
  const ahead = planRentCharges(terms, charges, payments, until);
  const asked = askedFor(terms, [...charges, ...ahead]);
  const open = (paid: LedgerPayment[]) =>
    unpaid(asked, paid, until).filter(({ charge }) => {
      const by = dueBy(charge);
      return by >= startOfUtcDay(now) && by <= until;
    });
  const rent = open(payments).find(({ charge }) => isLeaseRent(charge))?.charge;
  if (!rent) return null;
  const { dueDate: due, description, id } = rent;
  const by = dueBy(rent);
  const planned = autopay.filter(({ dueDate }) => dueDate.getTime() === due.getTime());
  const left = open([...payments, ...asPayments(planned)]).filter(
    ({ charge }) => dueBy(charge).getTime() === by.getTime(),
  );
  const cents = total(left);
  const autopayCents = planned.reduce((sum, turn) => sum + turn.cents, 0);
  const rest = left.find(({ charge }) => charge === rent);
  const fee = fees && rest && monthOf(rent) && feeAhead(fees, rest);
  return {
    key: keyOf(`rent_due:${description ?? id}`, rent),
    due,
    by,
    cents,
    more: cents > (rest?.outstandingCents ?? 0),
    ...(autopayCents > 0 && { autopayCents }),
    ...(fee && { fee }),
  };
}

/**
 * The latest rent to have become late, with everything that is overdue by now. Only what became
 * late with these emails on, and while the app knew of it: whoever turns them on or brings their
 * leases along has dealt with older ones. And only while it is news: rent that was paid in time is
 * open again once a deposit is refunded, and nobody is late because of that.
 */
export function rentTurnedLate(
  { terms, charges, payments }: NoticeLedger,
  since: Date,
  now: Date,
): (RentNotice & { lateFrom: Date; feeCents?: Cents }) | null {
  const asked = askedFor(terms, charges);
  const late = unpaid(asked, payments, now).filter(({ charge }) =>
    isOverdue(charge, terms.graceDays, now),
  );
  const lastDay = ({ charge }: ChargeAllocation) => graceEnd(charge, terms.graceDays);
  const rent = late
    .filter(({ charge }) => isLeaseRent(charge))
    .sort((a, b) => lastDay(a).getTime() - lastDay(b).getTime())
    .at(-1);
  if (!rent) return null;
  const { id, dueDate: due, createdAt } = rent.charge as StoredCharge;
  const lateFrom = daysAfter(lastDay(rent), 1);
  if (lateFrom < startOfUtcDay(since) || createdAt >= lateFrom) return null;
  if (now >= daysAfter(lateFrom, LATE_NEWS_DAYS)) return null;
  const atTheTime = payments.map((payment) =>
    payment.refundedAt && payment.refundedAt >= lateFrom
      ? { ...payment, status: 'SUCCEEDED' as const }
      : payment,
  );
  if (!unpaid(asked, atTheTime, now).some(({ charge }) => charge === rent.charge)) return null;
  const cents = total(late);
  const month = monthOf(rent.charge);
  const feeCents = total(
    late.filter(({ charge }) => month && charge.description === lateFeeKey(terms.id, month)),
  );
  return {
    key: keyOf(`rent_late:${id}`, rent.charge),
    due,
    by: dueBy(rent.charge),
    cents,
    more: cents > rent.outstandingCents + feeCents,
    lateFrom,
    ...(feeCents > 0 && { feeCents }),
  };
}

/** A lease in its last days that nobody has given notice for. */
export const endsSoon = (
  lease: {
    startDate: Date;
    endDate: Date;
    term: LeaseTermName;
    noticeGivenAt: Date | null;
    moveOutDate: Date | null;
  },
  now: Date,
): boolean =>
  lease.startDate <= now &&
  endsWithin(lease, LEASE_END_DAYS, now) &&
  !lease.noticeGivenAt &&
  !lease.moveOutDate;

export type StatusChange<Status extends string = string> = {
  id: string;
  fromStatus: Status | null;
  toStatus: Status | null;
};

/**
 * The change a tenant has yet to hear about, of all since these emails are on, oldest first. None
 * when a slip was put right before anybody was told: then it is back to what they know.
 */
export function repairNews<T extends StatusChange>(
  changes: readonly T[],
  told: (change: T) => boolean,
): T | null {
  const latest = changes.at(-1);
  if (!latest) return null;
  const known = changes.findLast(told)?.toStatus ?? changes[0].fromStatus;
  return latest.toStatus === known ? null : latest;
}
