import {
  nextLeaseStart,
  overlaps,
  parseLeaseDate,
  parseMoney,
  renewalEnd,
} from '@/lib/leases/core';
import { runsThrough, type LeaseTermName } from '@/lib/leases/current';
import { toCents, type RentSchedule } from '@/lib/ledger/core';
import { firstCharged, firstDayOf, leftWith, onPaper } from '@/lib/ledger/extras';
import { firstDueAfter } from '@/lib/ledger/lease-setup';
import { agreementOf } from './agreement';
import { fieldLabel } from './fields';
import { listedTwice, listText, longDate } from './format';
import { STEP, type EndDateOption, type WizardDraft, type WizardErrors } from './types';

export { nextLeaseStart, renewalEnd };

export function addMonths(date: Date, months: number): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, date.getUTCDate()));
}

/** Last day of the month `start` falls in. */
export function endOfMonth(start: Date): Date {
  return new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0));
}

/** Month to month has no end, so this only closes its first month: up to its second rent, or later. */
function firstMonthEnd(start: Date, rentDueDay: number): Date {
  const covered = new Date(firstDueAfter(start, rentDueDay).getTime() - 86_400_000);
  const month = endOfMonth(start);
  return covered > month ? covered : month;
}

/** Suggested end date for a new term starting on `start`. */
export function suggestedEndDate(
  start: Date,
  leaseType: WizardDraft['leaseType'],
  rentDueDay = 1,
): Date {
  return leaseType === 'month-to-month' ? firstMonthEnd(start, rentDueDay) : renewalEnd(start);
}

/** The end date an option implies: a full year is start + 1 year − 1 day; month-to-month ends the first month. */
export function endDateFor(
  start: Date,
  option: EndDateOption,
  custom: Date | null,
  rentDueDay = 1,
): Date | null {
  if (option === 'custom') return custom;
  const type = option === 'month-to-month' ? 'month-to-month' : 'fixed';
  return suggestedEndDate(start, type, rentDueDay);
}

const iso = (date: Date) => date.toISOString().slice(0, 10);

/** The end date each option gives; empty strings until the start date is valid. */
export function endOptionDates(
  startDate: string,
  rentDueDay = 1,
): { fullYear: string; monthToMonth: string } {
  const start = parseLeaseDate(startDate);
  if (!start) return { fullYear: '', monthToMonth: '' };
  return {
    fullYear: iso(suggestedEndDate(start, 'fixed')),
    monthToMonth: iso(suggestedEndDate(start, 'month-to-month', rentDueDay)),
  };
}

/** Applies the chosen end-date option to the draft: end date and lease type follow the option. */
export function withResolvedEnd(draft: WizardDraft): WizardDraft {
  const start = parseLeaseDate(draft.startDate);
  const custom = parseLeaseDate(draft.customEndDate);
  // A draft can hold a day that isn't one until it is put right.
  const due = draft.rentDueDay >= 1 && draft.rentDueDay <= 28 ? draft.rentDueDay : 1;
  const end = start ? endDateFor(start, draft.endOption, custom, due) : custom;
  return {
    ...draft,
    leaseType: draft.endOption === 'month-to-month' ? 'month-to-month' : 'fixed',
    endDate: end ? iso(end) : draft.endOption === 'custom' ? draft.customEndDate : '',
  };
}

/** What a lease says about its end: it has none, goes on from month to month, or is over then. */
export const termOf = (draft: Pick<WizardDraft, 'endOption' | 'options'>): LeaseTermName =>
  draft.endOption === 'month-to-month'
    ? 'MONTHLY'
    : draft.options.includes('auto-renew')
      ? 'FIXED_THEN_MONTHLY'
      : 'FIXED';

/** A lease by what its draft says so far, to see what it charges. Null until it has a day to begin on. */
export function scheduleOf(draft: WizardDraft): RentSchedule | null {
  const { rentDueDay, extras, prorateFirstMonth, prorateLastMonth } = draft;
  const startDate = parseLeaseDate(draft.startDate);
  const endDate = parseLeaseDate(draft.endDate);
  if (!startDate || !(rentDueDay >= 1 && rentDueDay <= 28)) return null;
  const hasEnd = endDate && endDate >= startDate;
  return onPaper({
    ...{ startDate, rentDueDay, extras, prorateFirstMonth, prorateLastMonth },
    ...(hasEnd ? { endDate, term: termOf(draft) } : { endDate: startDate, term: 'MONTHLY' }),
    monthlyRentCents: toCents(parseMoney(draft.monthlyRent) ?? '0'),
  });
}

/** What is wrong with what is charged with the rent, or taken off it. */
function extrasProblem(lease: RentSchedule): string | undefined {
  const { extras } = lease;
  const [first, last] = [firstCharged(lease), runsThrough(lease, null)];
  const over = extras.find(({ until }) => until && until < first);
  if (over) return `${over.name} ends before the first month of rent.`;
  const late = last && extras.find(({ from }) => from && firstDayOf(lease, from) > last);
  if (late) return `${late.name} starts after the lease ends.`;
  if (extras.some(({ id }) => leftWith(lease, id) < 0)) return 'More is taken off than the rent.';
}

/** The options of a draft whose lease has this term. Month to month goes on without being asked. */
export function optionsFor(options: string[], term: LeaseTermName): string[] {
  const goesOn = term === 'FIXED_THEN_MONTHLY';
  if (term === 'MONTHLY' || options.includes('auto-renew') === goesOn) return options;
  const others = options.filter((option) => option !== 'auto-renew');
  return goesOn ? ['auto-renew', ...others] : others;
}

export function validateTerms(
  draft: WizardDraft,
  opts: Pick<ReviewOptions, 'renewalSourceEnd' | 'taken'> = {},
): WizardErrors {
  const errors: WizardErrors = {};
  const start = parseLeaseDate(draft.startDate);
  const end = parseLeaseDate(draft.endDate);
  if (!start) errors.startDate = 'Enter a valid start date.';
  // The other end dates are worked out from the start.
  if (!end && (start || draft.endOption === 'custom')) errors.endDate = 'Enter a valid end date.';
  if (start && end && end < start) errors.endDate = 'End date must be on or after start date.';
  if (start && end && end >= start) {
    const other = opts.taken?.find((lease) => overlaps(lease, { startDate: start, endDate: end }));
    if (other)
      errors.startDate = `Already leased ${longDate(other.startDate)} to ${longDate(other.endDate)}.`;
  }
  if (start && opts.renewalSourceEnd) {
    const earliest = nextLeaseStart(opts.renewalSourceEnd);
    if (start < earliest) errors.startDate = 'Renewal must begin after the current lease ends.';
  }
  const notice = draft.renewalNoticeDays;
  if (!Number.isInteger(notice) || notice < 1 || notice > 365)
    errors.renewalNoticeDays = 'Enter 1 to 365 days.';
  return errors;
}

export function validateRentAndDeposit(draft: WizardDraft): WizardErrors {
  const errors: WizardErrors = {};
  const rent = parseMoney(draft.monthlyRent);
  if (!rent || Number(rent) <= 0) errors.monthlyRent = 'Enter a monthly rent greater than zero.';
  if (!parseMoney(draft.deposit)) errors.deposit = 'Enter a valid deposit.';
  if (draft.lateFeeEnabled && !parseMoney(draft.lateFee || '0'))
    errors.lateFee = 'Enter a valid late fee.';
  const positive = (value: string) => Number(parseMoney(value) ?? 0) > 0;
  if (draft.moveInFeeEnabled && !positive(draft.moveInFee))
    errors.moveInFee = 'Enter a move-in fee greater than zero.';
  for (const field of ['returnedPaymentFee', 'keyFee'] as const)
    if (draft[field].trim() && !parseMoney(draft[field])) errors[field] = 'Enter a valid amount.';
  if (!Number.isInteger(draft.graceDays) || draft.graceDays < 0 || draft.graceDays > 31)
    errors.graceDays = 'Enter 0 to 31 days.';
  if (!Number.isInteger(draft.rentDueDay) || draft.rentDueDay < 1 || draft.rentDueDay > 28)
    errors.rentDueDay = 'Enter a rent due day between 1 and 28.';
  const lease = errors.monthlyRent ? null : scheduleOf(draft);
  const problem = lease && extrasProblem(lease);
  if (problem) errors.extras = problem;
  return errors;
}

/** Everyone the lease names: tenants, occupants and the landlord. */
export function validatePeople(
  draft: WizardDraft,
  opts: { isRenewal?: boolean } = {},
): WizardErrors {
  const errors: WizardErrors = {};
  if (!opts.isRenewal && !draft.unitId) errors.unitId = 'Select a unit for this lease.';
  if (!draft.tenantIds.length) errors.tenantIds = 'Select at least one tenant.';
  if (draft.tenantIds.length && !draft.tenantIds.includes(draft.primaryTenantId))
    errors.primaryTenantId = 'Choose a primary tenant from the selected tenants.';
  if (new Set(draft.tenantIds).size !== draft.tenantIds.length)
    errors.tenantIds = 'Each tenant can be added only once.';
  const twice = listedTwice(draft.occupants, draft.tenantNames);
  if (twice.length)
    errors.occupants = `${listText(twice)} ${twice.length > 1 ? 'are already tenants' : 'is already a tenant'}.`;
  if (draft.occupants.trim().length > 200) errors.occupants = 'Keep this to 200 characters.';
  if (!draft.lessorName.trim()) errors.lessorName = 'Enter the landlord’s name.';
  if (!draft.lessorAddress.trim()) errors.lessorAddress = 'Enter the landlord’s address.';
  const email = draft.lessorEmail.trim();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    errors.lessorEmail = 'Enter a valid email address.';
  return errors;
}

export function validateDetails(draft: WizardDraft): WizardErrors {
  return draft.petDepositEnabled && !(Number(parseMoney(draft.petDeposit) ?? 0) > 0)
    ? { petDeposit: 'Enter a pet deposit greater than zero.' }
    : {};
}

/** What the wording still lacks, by name while that is only a few. */
export function missingText(blanks: string[], labels?: Record<string, string>): string {
  const names = blanks.map((key) => fieldLabel(key, labels));
  return names.length > 3 ? `${names.length} blanks to fill.` : `Missing: ${names.join(', ')}.`;
}

/** What is left to settle in the wording: a missing clause, blanks, or terms that disagree. */
export function validateAgreement(draft: WizardDraft): WizardErrors {
  const agreement = agreementOf(draft);
  if (!agreement) return { agreement: 'Choose a template for this lease.' };
  const { terms, blanks, conflicts } = agreement;
  const included = terms.filter((term) => term.included);
  if (!included.some((term) => term.section === 'CLAUSE'))
    return { agreement: 'Include at least one lease clause.' };
  if (included.some((term) => !term.title.trim() || !term.body.trim()))
    return { agreement: 'Give every clause a title and wording.' };
  return {
    ...(blanks.length ? { blanks: missingText(blanks, draft.template?.labels) } : {}),
    ...(conflicts.length
      ? {
          conflicts: `Conflicting terms: ${listText(conflicts.map((conflict) => conflict.subject))}.`,
        }
      : {}),
  };
}

export type ReviewOptions = {
  renewalSourceEnd?: Date | null;
  isRenewal?: boolean;
  /** Active leases of the same home. */
  taken?: { startDate: Date; endDate: Date }[];
};

export function validateStep(
  step: number,
  draft: WizardDraft,
  opts: ReviewOptions = {},
): WizardErrors {
  switch (step) {
    case STEP.term:
      return validateTerms(draft, opts);
    case STEP.rent:
      return validateRentAndDeposit(draft);
    case STEP.people:
      return validatePeople(draft, opts);
    case STEP.details:
      return validateDetails(draft);
    case STEP.agreement:
      return validateAgreement(draft);
    case STEP.review:
      return validateReview(draft, opts);
    default:
      return {};
  }
}

/** Everything that has to be right before a lease can start. */
export const validateReview = (draft: WizardDraft, opts: ReviewOptions = {}): WizardErrors =>
  Object.assign(
    {},
    ...[STEP.term, STEP.rent, STEP.people, STEP.details, STEP.agreement].map((step) =>
      validateStep(step, draft, opts),
    ),
  );

/** Overlap check shared with the leases lib: one active lease per unit, no overlaps. */
export function hasOverlap(
  proposed: { startDate: Date; endDate: Date },
  existing: { startDate: Date; endDate: Date }[],
): boolean {
  return existing.some((lease) => overlaps(lease, proposed));
}

export type ParsedTerms = {
  startDate: Date;
  endDate: Date;
  term: LeaseTermName;
  monthlyRent: string;
  deposit: string;
  lateFee: string;
  graceDays: number;
  rentDueDay: number;
  prorateFirstMonth: boolean;
  prorateLastMonth: boolean;
  moveInFee: string;
  petDeposit: string;
  occupants: string | null;
};

export function parseWizardTerms(draft: WizardDraft): ParsedTerms | null {
  const startDate = parseLeaseDate(draft.startDate);
  const endDate = parseLeaseDate(draft.endDate);
  const monthlyRent = parseMoney(draft.monthlyRent);
  const deposit = parseMoney(draft.deposit);
  const lateFee = draft.lateFeeEnabled ? parseMoney(draft.lateFee || '0') : '0.00';
  if (!startDate || !endDate || !monthlyRent || !deposit || !lateFee) return null;
  return {
    startDate,
    endDate,
    term: termOf(draft),
    monthlyRent,
    deposit,
    lateFee,
    graceDays: draft.graceDays,
    rentDueDay: draft.rentDueDay,
    prorateFirstMonth: draft.prorateFirstMonth,
    prorateLastMonth: draft.prorateLastMonth,
    moveInFee: draft.moveInFeeEnabled ? (parseMoney(draft.moveInFee) ?? '0.00') : '0.00',
    petDeposit: draft.petDepositEnabled ? (parseMoney(draft.petDeposit) ?? '0.00') : '0.00',
    occupants: draft.occupants.trim() || null,
  };
}
