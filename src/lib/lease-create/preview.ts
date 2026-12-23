import { LEASE_FIELDS } from './fields';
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

/** A made-up lease for which exactly these conditions hold. */
export function sampleContext(on: ReadonlySet<IncludeWhen>): TermsContext {
  const has = (condition: IncludeWhen) => on.has(condition);
  // Only a lease that starts between two due dates has a first period of its own, and only one that
  // ends between two has a last one.
  const midMonth = has('PRORATED') || has('RENT_STARTS_LATER');
  const goesOn = has('AUTO_RENEW') || has('MONTH_TO_MONTH');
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
    values: {
      ...Object.fromEntries(
        LEASE_FIELDS.filter((field) => field.source === 'lease').map((field) => [field.key, field.sample]),
      ),
      ...(midMonth ? { start_date: 'March 15, 2027' } : {}),
      ...(midMonth || has('PRORATED_END') ? { end_date: 'March 14, 2028' } : {}),
    },
  };
}
