import { describe, expect, it } from 'vitest';
import {
  addMonths,
  formatUsd,
  monthKey,
  rentDueDate,
  rentKey,
  type LedgerCharge,
} from '@/lib/ledger/core';
import { assessLateFee, type FeeLease } from '@/lib/ledger/late-fees';
import { previewScheduledCharges } from '@/lib/ledger/lease-setup';
import { feesFromDraft } from '@/lib/lease-create/fees';
import { amountText, longDate, ordinal } from '@/lib/lease-create/format';
import { genericContent } from '@/lib/lease-create/generic-lease';
import { contextFromDraft, resolveTerms } from '@/lib/lease-create/templates';
import { emptyDraft, type WizardDraft } from '@/lib/lease-create/types';
import { withResolvedEnd } from '@/lib/lease-create/validation';
import { parseLeaseDate } from '@/lib/leases/core';

const GENERAL = { ...genericContent('General'), id: 'general', version: 1 };
const lease = (overrides: Partial<WizardDraft>) =>
  withResolvedEnd(
    emptyDraft({
      startDate: '2027-03-01',
      monthlyRent: '1777',
      deposit: '1500',
      options: ['pets-allowed'],
      ...overrides,
    }),
  );
/** What the lease says, by clause. */
const wording = (draft: WizardDraft) =>
  new Map(
    resolveTerms(GENERAL, contextFromDraft(draft))
      .filter((term) => term.included)
      .map((term) => [term.id, term.body]),
  );
const amount = (cents: number) => amountText((cents / 100).toFixed(2));
const charges = (draft: WizardDraft) => {
  const startDate = parseLeaseDate(draft.startDate)!;
  return previewScheduledCharges({
    startDate,
    endDate: parseLeaseDate(draft.endDate)!,
    fees: feesFromDraft(draft),
    asOf: startDate,
  });
};

describe('the lease says what the ledger charges', () => {
  it('for the first month, whatever the start and due days are', () => {
    for (const startDate of [
      '2027-01-31',
      '2028-02-29',
      ...Array.from({ length: 31 }, (_, day) => `2027-03-${String(day + 1).padStart(2, '0')}`),
    ])
      for (const rentDueDay of [1, 5, 15, 28])
        for (const prorateFirstMonth of [true, false])
          for (const endOption of ['full-year', 'month-to-month'] as const) {
            const draft = lease({ startDate, rentDueDay, prorateFirstMonth, endOption });
            const about = `${startDate} due ${rentDueDay} ${prorateFirstMonth} ${endOption}`;
            const says = wording(draft);
            const { moveIn, monthly } = charges(draft);
            const start = parseLeaseDate(startDate)!;
            const opening = moveIn.find((row) => row.label.startsWith('Prorated'));

            expect(says.has('first-month'), about).toBe(Boolean(opening));
            if (opening) {
              expect(says.get('first-month'), about).toContain(formatUsd(opening.amountCents));
              expect(says.get('first-month'), about).toContain(longDate(start));
            }
            const month = monthKey(start);
            const first = rentDueDate(
              start.getUTCDate() <= rentDueDay ? month : addMonths(month, 1),
              rentDueDay,
            );
            expect(says.has('rent-start'), about).toBe(!opening && first > start);
            if (says.has('rent-start'))
              expect(says.get('rent-start'), about).toContain(longDate(first));
            // Month-to-month leases are only charged through their first month, so there may be no row.
            if (monthly.length) expect(monthly[0].date, about).toEqual(first);
            if (endOption === 'full-year') expect(monthly.length, about).toBeGreaterThan(10);
            expect(says.get('rent'), about).toContain(
              `$1,777.00 per month, due in advance on the ${ordinal(rentDueDay)} day`,
            );
          }
  });

  it('for the last month, whatever the end and due days are', () => {
    const lastDays = Array.from(
      { length: 31 },
      (_, day) => `2028-01-${String(day + 1).padStart(2, '0')}`,
    );
    for (const customEndDate of ['2027-03-31', '2027-04-02', '2028-02-29', ...lastDays])
      for (const rentDueDay of [1, 5, 15, 28])
        for (const prorateLastMonth of [true, false])
          for (const term of ['stops', 'goes on', 'month-to-month'] as const) {
            const draft = lease({
              rentDueDay,
              prorateLastMonth,
              ...(term === 'month-to-month'
                ? { endOption: 'month-to-month' }
                : { endOption: 'custom', customEndDate }),
              options: term === 'goes on' ? ['auto-renew'] : [],
            });
            const about = `${customEndDate} due ${rentDueDay} ${prorateLastMonth} ${term}`;
            const says = wording(draft);
            // Nobody knows the last day of a lease that goes on, so it says how it will be worked out.
            expect(says.has('move-out-month'), about).toBe(prorateLastMonth && term !== 'stops');
            if (term !== 'stops') {
              expect(says.has('last-month'), about).toBe(false);
              continue;
            }
            const last = charges(draft).monthly.at(-1);
            const part = last?.label.startsWith('Prorated') ? last : undefined;
            expect(says.has('last-month'), about).toBe(Boolean(part));
            const end = parseLeaseDate(customEndDate)!;
            if (part) {
              expect(says.get('last-month'), about).toContain(
                `rent for ${longDate(part.date)} through ${longDate(end)} is ${amount(part.amountCents)} instead`,
              );
              expect(part.amountCents, about).toBeLessThan(177700);
            }
            // In full where the switch is off, or where the month is whole.
            else if (last) expect(last.amountCents, about).toBe(177700);
          }
  });

  it('for deposits and fees, and nothing else', () => {
    const options = [true, false];
    for (const deposit of ['1500', '0'])
      for (const moveInFeeEnabled of options)
        for (const petDepositEnabled of options) {
          const draft = lease({
            deposit,
            moveInFeeEnabled,
            moveInFee: '125.50',
            petDepositEnabled,
            petDeposit: '300',
          });
          const says = wording(draft);
          const due = new Map(charges(draft).moveIn.map((row) => [row.label, row.amountCents]));
          for (const [id, label] of [
            ['deposit', 'Security deposit'],
            ['move-in-fee', 'Move-in fee'],
            ['pet-deposit', 'Pet deposit'],
          ]) {
            expect(says.has(id), label).toBe(due.has(label));
            if (due.has(label)) expect(says.get(id)).toContain(formatUsd(due.get(label)!));
          }
        }
  });

  it('for late fees: one a month, after the grace days', () => {
    const draft = lease({ lateFee: '60', graceDays: 6 });
    expect(wording(draft).get('late-fee')).toContain(
      'within 6 days after it is due, Tenant will pay one late fee of $60.00',
    );
    const terms: FeeLease = {
      id: 'lease',
      status: 'ACTIVE',
      startDate: new Date('2027-03-01'),
      endDate: new Date('2028-02-29'),
      monthlyRentCents: 177700,
      lateFeeCents: 6000,
      graceDays: 6,
      rentDueDay: 1,
      steps: null,
      extras: [],
      term: 'FIXED',
      state: null,
    };
    const rent: LedgerCharge = {
      id: 'rent',
      leaseId: 'lease',
      kind: 'RENT',
      amountCents: 177700,
      dueDate: new Date('2027-04-01'),
      description: rentKey('lease', '2027-04'),
    };
    const owes = (day: number, charges = [rent]) =>
      assessLateFee(terms, '2027-04', charges, [], new Date(Date.UTC(2027, 3, day)));
    // Due on the 1st, so the 7th is the sixth day after it.
    expect(owes(7)).toMatchObject({ eligible: false, reason: 'in-grace' });
    const late = owes(8);
    expect(late).toMatchObject({ eligible: true, fee: { amountCents: 6000 } });
    if (late.eligible)
      expect(owes(20, [rent, { ...late.fee, id: 'fee' }])).toMatchObject({
        reason: 'already-applied',
      });
    // No fee, no clause.
    expect(wording(lease({ lateFeeEnabled: false })).has('late-fee')).toBe(false);
    expect(wording(lease({ lateFee: '0' })).has('late-fee')).toBe(false);
  });
});
