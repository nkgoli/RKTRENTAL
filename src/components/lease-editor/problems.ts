import { STEP, type WizardDraft, type WizardErrors } from '@/lib/lease-create/types';
import { missingText, validateStep, type ReviewOptions } from '@/lib/lease-create/validation';
import { VALUE_SOURCES } from '@/lib/lease-create/value-sources';

const CHECKED = [STEP.people, STEP.term, STEP.rent, STEP.details, STEP.agreement];

/** The value each error is about, by which its control is found, in the order of the page. */
const CONTROL: Record<string, string> = {
  tenantIds: 'tenant_names',
  primaryTenantId: 'tenant_names',
  occupants: 'occupants',
  startDate: 'start_date',
  endDate: 'end_date',
  renewalNoticeDays: 'nonrenewal_notice_days',
  monthlyRent: 'monthly_rent',
  rentDueDay: 'rent_due_day',
  deposit: 'security_deposit',
  lateFee: 'late_fee',
  graceDays: 'grace_period_days',
  petDeposit: 'pet_deposit',
  extras: 'extras',
  moveInFee: 'move_in_fee',
  returnedPaymentFee: 'returned_payment_fee',
  keyFee: 'key_fee',
  lessorName: 'landlord_name',
  lessorAddress: 'landlord_address',
  lessorEmail: 'landlord_email',
};
const PLACES = Object.keys(CONTROL);
/** What the wording lacks comes after what the controls do. */
const placeOf = (key: string) => (PLACES.includes(key) ? PLACES.indexOf(key) : PLACES.length);

export type Problem = {
  key: string;
  message: string;
  /** The control that settles it. */
  token: string;
};

/** Everything between the lease and being sent. */
export function problemsOf(
  draft: WizardDraft,
  options: ReviewOptions,
  blanks: string[],
): { errors: WizardErrors; open: Problem[] } {
  const found = new Map(CHECKED.map((step) => [step, validateStep(step, draft, options)]));
  // A blank that goes away with another problem isn't listed as well.
  const own = blanks.filter((key) => {
    const step = VALUE_SOURCES[key]?.step;
    return (
      step === undefined || !Object.keys(found.get(step as (typeof CHECKED)[number]) ?? {}).length
    );
  });
  const errors: WizardErrors = Object.assign({}, ...found.values());
  if (own.length) errors.blanks = missingText(own, draft.template?.labels);
  else delete errors.blanks;
  const open = new Map<string, Problem>();
  const listed = Object.entries(errors).sort(([a], [b]) => placeOf(a) - placeOf(b));
  for (const [key, message] of listed) {
    if (open.has(message)) continue;
    open.set(message, {
      key,
      message,
      token: key === 'blanks' ? own[0] : (CONTROL[key] ?? key),
    });
  }
  return { errors, open: [...open.values()] };
}

/** What is pointed out before anybody asked to send it: only what cannot be right as it is. */
export const earlyErrors = (draft: WizardDraft, errors: WizardErrors): WizardErrors => ({
  ...(draft.startDate && draft.endDate
    ? { startDate: errors.startDate, endDate: errors.endDate }
    : {}),
  occupants: errors.occupants,
});
