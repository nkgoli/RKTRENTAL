/**
 * Pure statement rules behind the property Payments tab: one lease's charges (stored plus the
 * upcoming rent derived from the lease schedule), which payments settled each, and a display status.
 * Nothing here reads the database or the clock.
 */
import { dateFormat } from '@/lib/date-format';
import { goesOn, type LeaseSpan } from '@/lib/leases/current';
import {
  addMonths,
  compareCharges,
  computeBalance,
  dayOf,
  isByHand,
  isFromDeposit,
  isHeld,
  isPastGrace,
  isSettled,
  missingRent,
  monthKey,
  owedCharges,
  monthStart,
  rentParts,
  settle,
  stampOf,
  startOfUtcDay,
  type Cents,
  type ChargeKindName,
  type LedgerCharge,
  type LedgerPayment,
  type PaidWithName,
  type RentPart,
  type RentSchedule,
  type Timed,
} from './core';

export type StatementStatus =
  'PAID' | 'PARTIAL' | 'LATE' | 'DUE' | 'SCHEDULED' | 'RETURNED' | 'SETTLED' | 'WAIVED';

export type AppliedPayment = {
  paymentId: string;
  amountCents: Cents;
  date: Date | null;
  method: string;
};

export type StatementRow = {
  /** Stored charge id, or the deterministic rent key for a scheduled charge that has no row yet. */
  key: string;
  /**
   * What a change to it goes by: the charge's id, or the key of rent to come. Null for one that stays
   * as it is, because it is on a deposit's statement.
   */
  chargeId: string | null;
  /** What it was when somebody began to change it. */
  stamp: string;
  kind: ChargeKindName;
  /** True when derived from the lease schedule rather than stored. */
  derived: boolean;
  typeLabel: string;
  description: string;
  /** What a manager called it, where they added it and said so. */
  name: string | null;
  dueDate: Date;
  /** More time to pay it: the last day on which it isn't late. */
  payBy: Date | null;
  amountCents: Cents;
  /** What a month's rent is made of, where that is more than the rent. */
  parts: RentPart[];
  /** What it was before a manager changed it. */
  originalCents: Cents | null;
  /** A manager added it, so it can go again. What a lease charges stays on its ledger. */
  byHand: boolean;
  paidCents: Cents;
  /** Given back of a deposit once the lease was over. */
  returnedCents: Cents;
  balanceCents: Cents;
  status: StatementStatus;
  applied: AppliedPayment[];
};

export type LeaseStatement = {
  rows: StatementRow[];
  /** Charges minus settled payments for everything due by asOf; negative means credit. */
  balanceCents: Cents;
  chargedCents: Cents;
  paidCents: Cents;
};

/** In the order they are offered. */
export const CHARGE_KINDS: Record<ChargeKindName, string> = {
  OTHER: 'Fee',
  RENT: 'Rent',
  DEPOSIT: 'Security deposit',
  LATE_FEE: 'Late fee',
};
const SETUP_LABEL: Record<string, string> = {
  deposit: 'Security deposit',
  'move-in-fee': 'Move-in fee',
  'pet-deposit': 'Pet deposit',
};

/** Type column wording: move-in charges name themselves, everything else follows its kind. */
export function chargeTypeLabel(charge: Pick<LedgerCharge, 'kind' | 'description'>): string {
  const key = /^setup:(deposit|move-in-fee|pet-deposit):/.exec(charge.description ?? '');
  return key ? SETUP_LABEL[key[1]] : CHARGE_KINDS[charge.kind];
}

const monthOnly = dateFormat({ month: 'long' });
const monthAndYear = dateFormat({ month: 'short', year: 'numeric' });
const monthName = (key: string) => monthOnly(monthStart(key));

/** Rent for some days of a month: its first, its last or the rest of it. */
export const isPartRent = (charge: Pick<LedgerCharge, 'description' | 'coversThrough'>) =>
  Boolean(charge.coversThrough) || /^prorated:/.test(charge.description ?? '');

/** Human wording for a charge: generated keys become "October rent"; the unit lives in the group heading. */
export function describeCharge(
  charge: Pick<LedgerCharge, 'kind' | 'description' | 'coversThrough'>,
): string {
  const text = charge.description?.trim() ?? '';
  const setup = /^setup:(deposit|move-in-fee|pet-deposit):[^:]+(?::\d{4}-\d{2}-\d{2})?$/.exec(text);
  if (setup) return SETUP_LABEL[setup[1]];
  const generated = /^(rent|late-fee|prorated):[^:]+:(\d{4}-\d{2})(?:-\d{2})?$/.exec(text);
  if (!generated) return text || CHARGE_KINDS[charge.kind];
  const month = monthName(generated[2]);
  if (generated[1] === 'late-fee') return `${month} late fee`;
  return isPartRent(charge) ? `Prorated ${month} rent` : `${month} rent`;
}

/** In the order they are offered. */
export const PAID_WITH: Record<PaidWithName, string> = {
  CHECK: 'Check',
  CASH: 'Cash',
  ZELLE: 'Zelle',
  VENMO: 'Venmo',
  MONEY_ORDER: 'Money order',
  BANK_TRANSFER: 'Bank transfer',
  PAYPAL: 'PayPal',
  CASH_APP: 'Cash App',
  CARD: 'Card',
  OTHER: 'Other',
};

/** What carries a number of its own. */
export const isNumbered = (paidWith: PaidWithName | null | undefined) =>
  paidWith === 'CHECK' || paidWith === 'MONEY_ORDER';

type PaymentSource = Pick<
  LedgerPayment,
  'providerReference' | 'paymentMethodId' | 'autopayRunId' | 'paidWith' | 'checkNumber'
>;

/** "Check 1042", "Zelle", "Autopay", "Online payment"; recorded before the app asked, "Cash or check". */
export function paymentMethod(payment: PaymentSource): string {
  const { paidWith, checkNumber, providerReference } = payment;
  if (paidWith) return [PAID_WITH[paidWith], checkNumber].filter(Boolean).join(' ');
  if (payment.autopayRunId) return 'Autopay';
  if (payment.paymentMethodId) return 'Online payment';
  if (isHeld(payment)) return 'Paid earlier';
  if (isFromDeposit(payment)) return 'Deposit';
  return !providerReference || providerReference.startsWith('manual:')
    ? 'Cash or check'
    : 'Online payment';
}

/** One payment's name in a list. */
export const describePayment = (payment: PaymentSource): string =>
  payment.paidWith || payment.autopayRunId || payment.paymentMethodId
    ? paymentMethod(payment)
    : describePaymentReference(payment.providerReference);

/**
 * Human-readable payment reference for tables: "Rent · Oct 2026", "Move-in payment", "Online payment".
 * Raw ids such as `seed:seed-lease-maple-1:2026-10` or `manual:<lease>:<key>` are never shown.
 */
export function describePaymentReference(providerReference?: string | null): string {
  const ref = providerReference?.trim();
  if (!ref) return 'Recorded manually';
  const month = /(\d{4})-(\d{2})(?::catch-up)?$/.exec(ref);
  const label = month ? monthAndYear(monthStart(`${month[1]}-${month[2]}`)) : '';
  if (/^(?:seed|manual):.+:\d{4}-\d{2}(?::catch-up)?$/.test(ref) || /^mock-payment-.+-\d{4}-\d{2}$/.test(ref))
    return `Rent · ${label}`;
  if (ref.startsWith('refund:')) return 'Refund';
  if (isHeld({ providerReference }) || isFromDeposit({ providerReference })) return 'Deposit';
  if (/:setup$/.test(ref)) return 'Move-in payment';
  if (ref.startsWith('demo-returned:')) return label ? `Returned payment · ${label}` : 'Returned payment';
  if (ref.startsWith('seed:payout:')) return label ? `Owner payout · ${label}` : 'Owner payout';
  if (ref.startsWith('manual:')) return 'Recorded manually';
  return 'Online payment';
}

/**
 * Rent charges the lease schedule implies for months after asOf that have no stored row: through the
 * lease end, and the next one where it goes on from month to month. Stored rent charges are never
 * duplicated and past months are never invented.
 */
export function scheduledRent(
  lease: RentSchedule,
  charges: LedgerCharge[],
  asOf: Date,
): LedgerCharge[] {
  const today = startOfUtcDay(asOf);
  const month = monthKey(asOf);
  const next = addMonths(month, 1);
  const last = goesOn(lease) && monthKey(lease.endDate) < next ? next : monthKey(lease.endDate);
  return missingRent(lease, charges, month, last).filter(({ dueDate }) => dueDate > today);
}

/** Which payment paid which charge. With `asOf`, what is due later only gets what is left by then. */
export function applyPayments(
  charges: LedgerCharge[],
  payments: LedgerPayment[],
  asOf?: Date,
): Map<LedgerCharge, AppliedPayment[]> {
  return new Map(
    [...settle(charges, payments, asOf)].map(([charge, parts]) => [
      charge,
      parts.map(({ payment, cents }) => ({
        paymentId: payment.id ?? '',
        amountCents: cents,
        date: payment.paidAt ?? payment.createdAt ?? null,
        method: paymentMethod(payment),
      })),
    ]),
  );
}

export function statementStatus(
  input: Timed & { amountCents: Cents; paidCents: Cents; graceDays: number; asOf: Date },
): StatementStatus {
  const { amountCents, paidCents, dueDate, graceDays, asOf } = input;
  if (paidCents >= amountCents) return 'PAID';
  if (isPastGrace(input, graceDays, asOf)) return 'LATE';
  if (paidCents > 0) return 'PARTIAL';
  return dueDate.getTime() > startOfUtcDay(asOf).getTime() ? 'SCHEDULED' : 'DUE';
}

/** Builds one lease's statement rows, oldest first, including scheduled upcoming rent. */
export function buildLeaseStatement(input: {
  lease: RentSchedule;
  charges: LedgerCharge[];
  payments: LedgerPayment[];
  asOf: Date;
}): LeaseStatement {
  const { lease, payments, asOf } = input;
  const charges = owedCharges(lease, input.charges, payments);
  const upcoming = scheduledRent(lease, charges, asOf);
  const everything = [...charges, ...upcoming];
  const applied = applyPayments(everything, payments, asOf);
  const rows = everything.sort(compareCharges).map((charge): StatementRow => {
    const list = applied.get(charge) ?? [];
    const paidCents = list.reduce((sum, a) => sum + a.amountCents, 0);
    const returnedCents = charge.returnedCents ?? 0;
    const key = charge.id ?? charge.description ?? `${charge.leaseId}:${dayOf(charge.dueDate)}`;
    const byHand = isByHand(charge);
    // A deposit that was given back had been paid first.
    const amountCents = charge.amountCents + returnedCents;
    return {
      key,
      chargeId: charge.depositReturnId ? null : key,
      stamp: stampOf({ ...charge, amountCents }),
      kind: charge.kind,
      derived: !charge.id,
      typeLabel: chargeTypeLabel(charge),
      description: describeCharge(charge),
      name: (byHand && charge.description) || null,
      dueDate: charge.dueDate,
      payBy: charge.payBy ?? null,
      amountCents,
      parts: rentParts(lease, charge),
      originalCents: charge.originalCents ?? null,
      byHand,
      paidCents: paidCents + returnedCents,
      returnedCents,
      balanceCents: charge.amountCents - paidCents,
      status: isSettled(charge)
        ? 'SETTLED'
        : charge.amountCents
          ? statementStatus({
              amountCents: charge.amountCents,
              paidCents,
              dueDate: charge.dueDate,
              payBy: charge.payBy,
              graceDays: lease.graceDays,
              asOf,
            })
          : returnedCents > 0
            ? 'RETURNED'
            : 'WAIVED',
      applied: list,
    };
  });
  const due = computeBalance(charges, payments, asOf);
  const settled = payments.reduce((s, p) => (p.status === 'SUCCEEDED' ? s + p.amountCents : s), 0);
  return {
    rows,
    chargedCents: due.chargedCents,
    paidCents: settled,
    balanceCents: due.chargedCents - settled,
  };
}

export type TermGroup = {
  leaseId: string;
  label: string;
  rows: StatementRow[];
};

/** "May 2026 – Apr 2027", or "May 2026" inside one month. */
export function termLabel(start: Date, end: Date): string {
  const [from, to] = [monthAndYear(start), monthAndYear(end)];
  return from === to ? from : `${from} – ${to}`;
}

/** The same for a lease: "Since May 2026" while it goes from month to month. */
export const spanLabel = ({ start, end, monthly }: LeaseSpan): string =>
  monthly ? `Since ${termLabel(start, start)}` : termLabel(start, end);

/**
 * Period heading for a group of listed charges. The lease term is used only when the listed charges
 * reach both ends of it, and don't go on beyond; otherwise the heading spans the charges shown.
 */
export function periodLabel(
  lease: Pick<RentSchedule, 'startDate' | 'endDate' | 'term'>,
  rows: Pick<StatementRow, 'dueDate'>[],
): string {
  const { startDate: start, endDate: end } = lease;
  if (rows.length === 0) return termLabel(start, end);
  const times = rows.map((r) => r.dueDate.getTime());
  const first = new Date(Math.min(...times));
  const last = new Date(Math.max(...times));
  const covers =
    monthKey(first) <= monthKey(start) &&
    (goesOn(lease) ? monthKey(last) === monthKey(end) : monthKey(last) >= monthKey(end));
  return covers ? termLabel(start, end) : termLabel(first, last);
}

/** Always two decimal places: $3,395.00, -$12.50. */
export function formatMoney(cents: Cents): string {
  const abs = Math.abs(cents);
  return `${cents < 0 ? '-' : ''}$${Math.floor(abs / 100).toLocaleString('en-US')}.${String(abs % 100).padStart(2, '0')}`;
}

/** With a real minus where it is taken off something: "−$100.00". */
export const signedMoney = (cents: Cents, money = formatMoney): string =>
  cents < 0 ? `−${money(-cents)}` : money(cents);
