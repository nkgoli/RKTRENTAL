import { parseLeaseDate, parseMoney } from '@/lib/leases/core';
import {
  previewScheduledCharges,
  type ChargesPreview,
  type PreviewRow,
} from '@/lib/ledger/lease-setup';
import { goesOn } from '@/lib/leases/current';
import { extrasOn, rentForDays, rentFrom, rentMonthOn, type RentSchedule } from '@/lib/ledger/core';
import { firstDayOf, firstMonthOf, keptOn, lastDayOf } from '@/lib/ledger/extras';
import { feesFromDraft } from './fees';
import { amountText, listText, longDate, ordinal } from './format';
import { lower } from './templates';
import type { WizardDraft } from './types';
import { scheduleOf, termOf } from './validation';

/** The facts and charges a lease opens with, the same wherever it is written, read or signed. */

export type LeaseFact = {
  label: string;
  value: string;
  /** Every lease states this, so a gap is shown until it is filled. */
  needed?: boolean;
};
export type LeaseCharge = { label: string; when: string; amount: string; total?: boolean };
export type LeaseSummary = { facts: LeaseFact[]; charges: LeaseCharge[] };

export const money = (cents: number): string => amountText((cents / 100).toFixed(2));
const monthName = (date: Date) =>
  date.toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' });
const isCharged = (value: string) => Number(parseMoney(value) ?? 0) > 0;

export type MoveIn = {
  rows: PreviewRow[];
  totalCents: number;
  /** The rent that follows, one row for each month up to the end date, or further if it goes on. */
  recurring: PreviewRow[];
};

/**
 * What is due on the start date: the move-in charges and a first rent that falls on that day.
 * Regroups the rows the ledger will hold; the amounts are its own.
 */
export function splitMoveIn(preview: ChargesPreview, start: Date): MoveIn {
  const [first, ...rest] = preview.monthly;
  if (!first || first.date.getTime() !== start.getTime())
    return {
      rows: preview.moveIn,
      totalCents: preview.moveInTotalCents,
      recurring: preview.monthly,
    };
  return {
    rows: [...preview.moveIn, { ...first, label: `${monthName(first.date)} rent` }],
    totalCents: preview.moveInTotalCents + first.amountCents,
    recurring: rest,
  };
}

/**
 * Null until the dates are valid. The ledger leaves out rent from before the month it is asked in;
 * the lease itself says what is due from its first day, so that is the default.
 */
export function moveInCharges(draft: WizardDraft, asOf?: Date): MoveIn | null {
  const startDate = parseLeaseDate(draft.startDate);
  const endDate = parseLeaseDate(draft.endDate);
  if (!startDate || !endDate || endDate < startDate) return null;
  const fees = feesFromDraft(draft);
  const preview = previewScheduledCharges({
    startDate,
    endDate,
    goesOn: goesOn({ term: termOf(draft) }),
    fees,
    asOf: asOf ?? startDate,
  });
  const moveIn = splitMoveIn(preview, startDate);
  // The rent that a lease states is without them, so what comes with it is named.
  const extras = extrasOn({ ...fees, steps: null }, startDate).map(({ name }) => lower(name));
  const named = (label: string) => label.replace(/\brent\b/, (rent) => listText([rent, ...extras]));
  return { ...moveIn, rows: moveIn.rows.map((row) => ({ ...row, label: named(row.label) })) };
}

/**
 * What is charged with the rent, or taken off it, in the words of a lease. Until it is known when that
 * starts, nobody can say on which days a month of it begins.
 */
export function extraRows(
  { extras, rentDueDay }: Pick<RentSchedule, 'extras'> & Pick<WizardDraft, 'rentDueDay'>,
  lease: RentSchedule | null,
): LeaseCharge[] {
  return extras
    .flatMap((extra) => (lease ? (keptOn(lease, extra) ?? []) : extra))
    .map(({ name, cents, from, until }) => {
      const row = (when: string, sum = cents) => ({
        ...{ label: name, when },
        amount: sum < 0 ? `-${money(-sum)}` : money(sum),
      });
      if (!lease || (!from && !until)) return row(`${ordinal(rentDueDay)} of each month`);
      const first = from ?? firstMonthOf(lease);
      const day = firstDayOf(lease, first);
      const last = until && lastDayOf(lease, until);
      if (last && first === until) {
        // What a month costs that isn't whole is by the day, and so is this.
        const month = rentMonthOn(lease, day);
        const through =
          day > month.from ? last : (rentFrom(lease, day)?.coversThrough ?? month.until);
        const sum = rentForDays(cents, day, through, rentDueDay);
        return row(`${longDate(day)} to ${longDate(last)}`, sum);
      }
      const since = from ? `from ${longDate(day)}` : '';
      const to = last ? `${from ? 'to' : 'until'} ${longDate(last)}` : '';
      return row(['Each month', since, to].filter(Boolean).join(' '));
    });
}

export function termText(draft: Pick<WizardDraft, 'startDate' | 'endDate' | 'endOption'>): string {
  const start = parseLeaseDate(draft.startDate);
  const end = parseLeaseDate(draft.endDate);
  if (!start) return '';
  if (draft.endOption === 'month-to-month') return `Month to month from ${longDate(start)}`;
  return end && end >= start ? `${longDate(start)} to ${longDate(end)}` : '';
}

const afterDays = (days: number) =>
  days > 0 ? `After ${days} ${days === 1 ? 'day' : 'days'}` : 'After the due date';

/** A deposit at its full amount, saying how much of it the landlord holds from the last lease. */
function depositRow(label: string, amount: string, held: string, start: string): LeaseCharge {
  const kept = isCharged(held);
  const covered = Number(parseMoney(held) ?? 0) >= Number(parseMoney(amount) ?? 0);
  return {
    label,
    when: !kept ? start : covered ? 'Already held' : `${amountText(held)} already held`,
    amount: amountText(amount),
  };
}

function charges(draft: WizardDraft): LeaseCharge[] {
  const rows: LeaseCharge[] = [];
  if (isCharged(draft.monthlyRent))
    rows.push({
      label: 'Rent',
      when: `${ordinal(draft.rentDueDay)} of each month`,
      amount: amountText(draft.monthlyRent),
    });
  rows.push(...extraRows(draft, scheduleOf(draft)));
  const moveIn = moveInCharges(draft);
  const start = parseLeaseDate(draft.startDate);
  const day = start ? longDate(start) : '';
  // Deposits read better at their full amount, so they are written out below.
  const first = (moveIn?.rows ?? []).filter((row) => !/deposit/i.test(row.label));
  for (const row of first.sort((a, b) => Number(a.group === 'move-in') - Number(b.group === 'move-in')))
    rows.push({ label: row.label, when: day, amount: money(row.amountCents) });
  if (isCharged(draft.deposit))
    rows.push(depositRow('Security deposit', draft.deposit, draft.heldDeposit, day));
  if (draft.petDepositEnabled && isCharged(draft.petDeposit))
    rows.push(depositRow('Pet deposit', draft.petDeposit, draft.heldPetDeposit, day));
  if (moveIn?.totalCents)
    rows.push({
      // Nobody moves in when a lease is renewed.
      label: draft.heldDeposit ? 'Due at start' : 'Due at move-in',
      when: day,
      amount: money(moveIn.totalCents),
      total: true,
    });
  if (draft.lateFeeEnabled && isCharged(draft.lateFee))
    rows.push({
      label: 'Late fee',
      when: afterDays(draft.graceDays),
      amount: amountText(draft.lateFee),
    });
  if (isCharged(draft.returnedPaymentFee))
    rows.push({
      label: 'Returned payment',
      when: 'Each',
      amount: amountText(draft.returnedPaymentFee),
    });
  if (isCharged(draft.keyFee))
    rows.push({ label: 'Key replacement', when: 'Each', amount: amountText(draft.keyFee) });
  return rows;
}

export const leaseSummary = (draft: WizardDraft): LeaseSummary => ({
  facts: [
    { label: 'Landlord', value: draft.lessorName.trim(), needed: true },
    { label: 'Tenant', value: draft.tenantNames, needed: true },
    { label: 'Home', value: draft.propertyAddress, needed: true },
    { label: 'Term', value: termText(draft), needed: true },
    { label: 'Other occupants', value: draft.occupants.trim() },
  ],
  charges: charges(draft),
});
