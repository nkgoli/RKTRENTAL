/**
 * Pure statement rules behind the property Payments tab: one lease's charges (stored plus the
 * upcoming rent derived from the lease schedule), which payments settled each, and a display status.
 * Nothing here reads the database or the clock.
 */
import { goesOn, type LeaseSpan } from '@/lib/leases/current';
import {
  addMonths,
  computeBalance,
  isPastGrace,
  monthKey,
  owedCharges,
  monthStart,
  rentKey,
  rentDueDate,
  rentRunsOn,
  startOfUtcDay,
  type Cents,
  type ChargeKindName,
  type LedgerCharge,
  type LedgerPayment,
  type PaidWithName,
  type RentSchedule,
} from './core';

export type StatementStatus = 'PAID' | 'PARTIAL' | 'LATE' | 'DUE' | 'SCHEDULED' | 'RETURNED';

export type AppliedPayment = {
  paymentId: string;
  amountCents: Cents;
  date: Date | null;
  method: string;
};

export type StatementRow = {
  /** Stored charge id, or the deterministic rent key for a scheduled charge that has no row yet. */
  key: string;
  chargeId: string | null;
  kind: ChargeKindName;
  /** True when derived from the lease schedule rather than stored. */
  derived: boolean;
  typeLabel: string;
  description: string;
  dueDate: Date;
  amountCents: Cents;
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

const KIND_LABEL: Record<ChargeKindName, string> = {
  RENT: 'Rent',
  LATE_FEE: 'Late fee',
  DEPOSIT: 'Security deposit',
  OTHER: 'Fee',
};
const kindOrder: Record<ChargeKindName, number> = { RENT: 0, DEPOSIT: 1, LATE_FEE: 2, OTHER: 3 };
const SETUP_LABEL: Record<string, string> = {
  deposit: 'Security deposit',
  'move-in-fee': 'Move-in fee',
  'pet-deposit': 'Pet deposit',
};

/** Type column wording: move-in charges name themselves, everything else follows its kind. */
export function chargeTypeLabel(charge: Pick<LedgerCharge, 'kind' | 'description'>): string {
  const key = /^setup:(deposit|move-in-fee|pet-deposit):/.exec(charge.description ?? '');
  return key ? SETUP_LABEL[key[1]] : KIND_LABEL[charge.kind];
}

export const kindLabel = (kind: ChargeKindName) => KIND_LABEL[kind];

const monthName = (key: string) =>
  monthStart(key).toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' });

/** Deterministic keys are stored in Charge.description; manual charges must never collide with them. */
export const isReservedDescription = (value: string) =>
  /^(rent|prorated|late-fee|setup):/i.test(value.trim());

/** Human wording for a charge: generated keys become "October rent"; the unit lives in the group heading. */
export function describeCharge(charge: Pick<LedgerCharge, 'kind' | 'description'>): string {
  const text = charge.description?.trim() ?? '';
  const setup = /^setup:(deposit|move-in-fee|pet-deposit):[^:]+$/.exec(text);
  if (setup) return SETUP_LABEL[setup[1]];
  const prorated = /^prorated:[^:]+:(\d{4})-(\d{2})-\d{2}$/.exec(text);
  if (prorated) return `Prorated ${monthName(`${prorated[1]}-${prorated[2]}`)} rent`;
  const generated = /^(rent|late-fee):[^:]+:(\d{4}-\d{2})$/.exec(text);
  if (generated)
    return generated[1] === 'rent'
      ? `${monthName(generated[2])} rent`
      : `${monthName(generated[2])} late fee`;
  return text || KIND_LABEL[charge.kind];
}

/** In the order they are offered. */
export const PAID_WITH: Record<PaidWithName, string> = {
  CHECK: 'Check',
  CASH: 'Cash',
  ZELLE: 'Zelle',
  MONEY_ORDER: 'Money order',
  BANK_TRANSFER: 'Bank transfer',
  OTHER: 'Other',
};

/** What carries a number of its own. */
export const isNumbered = (paidWith: PaidWithName | null | undefined) =>
  paidWith === 'CHECK' || paidWith === 'MONEY_ORDER';

type PaymentSource = Pick<LedgerPayment, 'providerReference' | 'paidWith' | 'checkNumber'>;

/** "Check 1042", "Zelle", "Online payment"; recorded before the app asked, "Cash or check". */
export function paymentMethod(payment: PaymentSource): string {
  const { paidWith, checkNumber, providerReference } = payment;
  if (paidWith) return [PAID_WITH[paidWith], checkNumber].filter(Boolean).join(' ');
  return !providerReference || providerReference.startsWith('manual:')
    ? 'Cash or check'
    : 'Online payment';
}

/** One payment's name in a list. */
export const describePayment = (payment: PaymentSource): string =>
  payment.paidWith ? paymentMethod(payment) : describePaymentReference(payment.providerReference);

/**
 * Human-readable payment reference for tables: "Rent · Oct 2026", "Move-in payment", "Online payment".
 * Raw ids such as `seed:seed-lease-maple-1:2026-10` or `manual:<lease>:<key>` are never shown.
 */
export function describePaymentReference(providerReference?: string | null): string {
  const ref = providerReference?.trim();
  if (!ref) return 'Recorded manually';
  const month = /(\d{4})-(\d{2})(?::catch-up)?$/.exec(ref);
  const label = month
    ? monthStart(`${month[1]}-${month[2]}`).toLocaleDateString('en-US', {
        month: 'short',
        year: 'numeric',
        timeZone: 'UTC',
      })
    : '';
  if (/^(?:seed|manual):.+:\d{4}-\d{2}(?::catch-up)?$/.test(ref) || /^mock-payment-.+-\d{4}-\d{2}$/.test(ref))
    return `Rent · ${label}`;
  if (/:setup$/.test(ref)) return 'Move-in payment';
  if (ref.startsWith('demo-returned:')) return label ? `Returned payment · ${label}` : 'Returned payment';
  if (ref.startsWith('refund:')) return 'Refund';
  if (ref.startsWith('seed:payout:')) return label ? `Owner payout · ${label}` : 'Owner payout';
  if (ref.startsWith('manual:')) return 'Recorded manually';
  return 'Online payment';
}

const paymentTime = (p: LedgerPayment) => (p.paidAt ?? p.createdAt)?.getTime() ?? 0;

const compareCharges = (a: LedgerCharge, b: LedgerCharge) =>
  a.dueDate.getTime() - b.dueDate.getTime() ||
  kindOrder[a.kind] - kindOrder[b.kind] ||
  (a.description ?? '').localeCompare(b.description ?? '');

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
  if (lease.status !== 'ACTIVE' || lease.monthlyRentCents <= 0) return [];
  const have = new Set(charges.map((c) => c.description));
  const today = startOfUtcDay(asOf).getTime();
  const next = addMonths(monthKey(asOf), 1);
  const last = goesOn(lease) && monthKey(lease.endDate) < next ? next : monthKey(lease.endDate);
  const out: LedgerCharge[] = [];
  for (
    let month = [monthKey(lease.startDate), monthKey(asOf)].sort().at(-1) as string;
    month <= last;
    month = addMonths(month, 1)
  ) {
    const description = rentKey(lease.id, month);
    const dueDate = rentDueDate(month, lease.rentDueDay);
    if (have.has(description) || dueDate.getTime() <= today || !rentRunsOn(lease, dueDate)) continue;
    out.push({
      leaseId: lease.id,
      kind: 'RENT',
      amountCents: lease.monthlyRentCents,
      dueDate,
      description,
    });
  }
  return out;
}

/** Applies settled payments to charges oldest-first, remembering which payment paid which charge. */
export function applyPayments(
  charges: LedgerCharge[],
  payments: LedgerPayment[],
): Map<LedgerCharge, AppliedPayment[]> {
  const queue = payments
    .filter((p) => p.status === 'SUCCEEDED' && p.amountCents > 0)
    .sort((a, b) => paymentTime(a) - paymentTime(b))
    .map((p) => ({ payment: p, left: p.amountCents }));
  const out = new Map<LedgerCharge, AppliedPayment[]>();
  let cursor = 0;
  for (const charge of charges.slice().sort(compareCharges)) {
    const applied: AppliedPayment[] = [];
    let need = charge.amountCents;
    while (need > 0 && cursor < queue.length) {
      const entry = queue[cursor];
      const take = Math.min(need, entry.left);
      if (take > 0) {
        applied.push({
          paymentId: entry.payment.id ?? '',
          amountCents: take,
          date: entry.payment.paidAt ?? entry.payment.createdAt ?? null,
          method: paymentMethod(entry.payment),
        });
        entry.left -= take;
        need -= take;
      }
      if (entry.left === 0) cursor += 1;
    }
    out.set(charge, applied);
  }
  return out;
}

export function statementStatus(input: {
  amountCents: Cents;
  paidCents: Cents;
  dueDate: Date;
  graceDays: number;
  asOf: Date;
}): StatementStatus {
  const { amountCents, paidCents, dueDate, graceDays, asOf } = input;
  if (paidCents >= amountCents) return 'PAID';
  if (isPastGrace(dueDate, graceDays, asOf)) return 'LATE';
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
  const applied = applyPayments(everything, payments);
  const rows = everything.sort(compareCharges).map((charge): StatementRow => {
    const list = applied.get(charge) ?? [];
    const paidCents = list.reduce((sum, a) => sum + a.amountCents, 0);
    const returnedCents = charge.returnedCents ?? 0;
    return {
      key: charge.id ?? charge.description ?? `${charge.leaseId}:${charge.dueDate.toISOString()}`,
      chargeId: charge.id ?? null,
      kind: charge.kind,
      derived: !charge.id,
      typeLabel: chargeTypeLabel(charge),
      description: describeCharge(charge),
      dueDate: charge.dueDate,
      // A deposit that was given back had been paid first.
      amountCents: charge.amountCents + returnedCents,
      paidCents: paidCents + returnedCents,
      returnedCents,
      balanceCents: charge.amountCents - paidCents,
      status:
        returnedCents > 0 && charge.amountCents === 0
          ? 'RETURNED'
          : statementStatus({
              amountCents: charge.amountCents,
              paidCents,
              dueDate: charge.dueDate,
              graceDays: lease.graceDays,
              asOf,
            }),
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
  const fmt = (d: Date) =>
    d.toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
  return fmt(start) === fmt(end) ? fmt(start) : `${fmt(start)} – ${fmt(end)}`;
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
