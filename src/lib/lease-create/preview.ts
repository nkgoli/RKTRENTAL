import { LEASE_FIELDS } from './fields';
import { longDate } from './format';
import { usualValues } from './template-content';
import { INCLUDE_WHEN, type IncludeWhen, type TemplateContent, type TermsContext } from './templates';

/** Conditions that rule each other out, shown as one choice. */
export const PREVIEW_CHOICES: { label: string; options: IncludeWhen[] }[] = [
  { label: 'Term', options: ['FIXED_TERM', 'MONTH_TO_MONTH'] },
  { label: 'After end date', options: ['AUTO_RENEW', 'NO_AUTO_RENEW'] },
  { label: 'Pets', options: ['PETS_ALLOWED', 'NO_PETS'] },
  { label: 'Property', options: ['MULTI_UNIT', 'SINGLE_FAMILY'] },
];
const paired = new Set(PREVIEW_CHOICES.flatMap((choice) => choice.options));

/** Conditions that are simply on or off. */
export const PREVIEW_SWITCHES = INCLUDE_WHEN.filter(
  (condition) => condition !== 'ALWAYS' && !paired.has(condition),
);

/** What this template's wording reacts to; there is no point in switching anything else. */
export const conditionsUsed = (content: Pick<TemplateContent, 'items'>): Set<IncludeWhen> =>
  new Set(content.items.map((item) => item.includeWhen));

export const SAMPLE_CONDITIONS: IncludeWhen[] = [
  'FIXED_TERM', 'AUTO_RENEW', 'NO_PETS', 'MULTI_UNIT',
  ...PREVIEW_SWITCHES.filter((condition) => !['FLOOD_ZONE', 'PRE_1978', 'PRORATED', 'RENT_STARTS_LATER', 'PRORATED_END', 'PET_DEPOSIT'].includes(condition)),
];

/** The lease this template makes when nothing else is chosen. */
export function usualConditions({ defaultFees }: Pick<TemplateContent, 'defaultFees'>): Set<IncludeWhen> {
  const usual = usualValues(defaultFees);
  const pets = Boolean(defaultFees.petsAllowed);
  const settled: [IncludeWhen, boolean][] = [
    ['PETS_ALLOWED', pets],
    ['NO_PETS', !pets],
    ['PET_DEPOSIT', pets && 'pet_deposit' in usual],
    ['LATE_FEE', 'late_fee' in usual],
    ['RETURNED_FEE', 'returned_payment_fee' in usual],
    ['MOVE_IN_FEE', 'move_in_fee' in usual],
    ['KEY_FEE', 'key_fee' in usual],
  ];
  const on = new Set(SAMPLE_CONDITIONS);
  for (const [condition, holds] of settled)
    if (holds) on.add(condition);
    else on.delete(condition);
  return on;
}

/** Every date in some wording, this many days later. */
const later = (text: string, days: number): string =>
  text.replace(/[A-Z][a-z]+ \d+, \d{4}/g, (date) => {
    const moved = new Date(`${date} UTC`);
    moved.setUTCDate(moved.getUTCDate() + days);
    return longDate(moved);
  });

/** A made-up lease for which exactly these conditions hold, with the template's usual terms. */
export function sampleContext(
  on: ReadonlySet<IncludeWhen>,
  fees?: TemplateContent['defaultFees'],
): TermsContext {
  const has = (condition: IncludeWhen) => on.has(condition);
  // Only a lease that starts between two due dates has a first period of its own, and only one that
  // ends between two has a last one.
  const midMonth = has('PRORATED') || has('RENT_STARTS_LATER');
  const goesOn = has('AUTO_RENEW') || has('MONTH_TO_MONTH');
  // Samples are for rent that is due on the 1st.
  const values: Record<string, string> = {
    ...Object.fromEntries(
      LEASE_FIELDS.filter((field) => field.source === 'lease').map((field) => [field.key, field.sample]),
    ),
    ...(midMonth ? { start_date: 'March 15, 2027' } : {}),
    ...(midMonth || has('PRORATED_END') ? { end_date: 'March 14, 2028' } : {}),
  };
  if (fees) {
    const days = (fees.rentDueDay ?? 1) - 1;
    for (const key in values) values[key] = later(values[key], days);
    Object.assign(values, usualValues(fees));
  }
  return {
    leaseType: has('MONTH_TO_MONTH') ? 'month-to-month' : 'fixed',
    autoRenew: has('AUTO_RENEW'),
    petsAllowed: has('PETS_ALLOWED'),
    petFee: has('PETS_ALLOWED') && has('PET_DEPOSIT'),
    assignedParking: has('ASSIGNED_PARKING'),
    propertyType: has('SINGLE_FAMILY') ? 'SINGLE_UNIT' : 'MULTI_UNIT',
    tenantUtilities: has('TENANT_UTILITIES') ? ['Electricity', 'Internet'] : [],
    landlordUtilities: has('LANDLORD_UTILITIES'),
    yearBuilt: has('PRE_1978') ? 1965 : 2005,
    balconyPatio: has('BALCONY_PATIO'),
    sharedLaundry: has('SHARED_LAUNDRY'),
    floodZone: has('FLOOD_ZONE'),
    securityDeposit: has('SECURITY_DEPOSIT'),
    prorated: has('PRORATED'),
    rentStartsLater: has('RENT_STARTS_LATER') && !has('PRORATED'),
    proratedEnd: has('PRORATED_END') && !goesOn,
    proratedMoveOut: has('PRORATED_MOVE_OUT') && goesOn,
    lateFee: has('LATE_FEE'),
    returnedFee: has('RETURNED_FEE'),
    keyFee: has('KEY_FEE'),
    moveInFee: has('MOVE_IN_FEE'),
    appliances: has('APPLIANCES'),
    landlordPhone: has('LANDLORD_PHONE'),
    values,
  };
}
