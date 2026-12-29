import { parseLeaseDate, parseMoney } from '@/lib/leases/core';
import { addMonths, monthKey, rentDueDate, toCents } from '@/lib/ledger/core';
import { prorateFirstMonth, prorateLastMonth, type Proration } from '@/lib/ledger/lease-setup';
import { fieldsIn, fillWording, isLeaseField } from './fields';
import { amountText, dateText, listText, longDate, ordinal } from './format';
import { VALUE_SOURCES } from './value-sources';

/** The stored template definition is copied into every draft and signed snapshot. */
export type TemplateSection = 'CLAUSE' | 'RULE' | 'DISCLOSURE';
export const SECTIONS: TemplateSection[] = ['CLAUSE', 'RULE', 'DISCLOSURE'];
export const SECTION_TITLES: Record<TemplateSection, string> = {
  CLAUSE: 'Terms',
  RULE: 'House rules',
  DISCLOSURE: 'Disclosures',
};
export const INCLUDE_WHEN = [
  'ALWAYS', 'FIXED_TERM', 'MONTH_TO_MONTH', 'AUTO_RENEW', 'NO_AUTO_RENEW',
  'PRORATED', 'RENT_STARTS_LATER', 'PRORATED_END', 'PRORATED_MOVE_OUT', 'LATE_FEE', 'RETURNED_FEE', 'KEY_FEE', 'MOVE_IN_FEE', 'SECURITY_DEPOSIT',
  'PETS_ALLOWED', 'NO_PETS', 'PET_DEPOSIT', 'ASSIGNED_PARKING',
  'TENANT_UTILITIES', 'LANDLORD_UTILITIES', 'APPLIANCES', 'LANDLORD_PHONE',
  'MULTI_UNIT', 'SINGLE_FAMILY', 'BALCONY_PATIO', 'SHARED_LAUNDRY', 'FLOOD_ZONE', 'PRE_1978',
] as const;
export type IncludeWhen = (typeof INCLUDE_WHEN)[number];
/** Conditions no single lease can meet at once, so their clauses never appear side by side. */
export const NEVER_TOGETHER: readonly (readonly [IncludeWhen, IncludeWhen])[] = [
  ['FIXED_TERM', 'MONTH_TO_MONTH'],
  ['AUTO_RENEW', 'MONTH_TO_MONTH'],
  ['NO_AUTO_RENEW', 'MONTH_TO_MONTH'],
  ['AUTO_RENEW', 'NO_AUTO_RENEW'],
  ['PRORATED', 'RENT_STARTS_LATER'],
  ['PRORATED_END', 'MONTH_TO_MONTH'],
  ['PRORATED_END', 'AUTO_RENEW'],
  ['PRORATED_END', 'PRORATED_MOVE_OUT'],
  ['PRORATED_MOVE_OUT', 'NO_AUTO_RENEW'],
  ['PETS_ALLOWED', 'NO_PETS'],
  ['PET_DEPOSIT', 'NO_PETS'],
  ['MULTI_UNIT', 'SINGLE_FAMILY'],
];
export const canMeet = (a: IncludeWhen, b: IncludeWhen): boolean =>
  !NEVER_TOGETHER.some((pair) => pair.includes(a) && pair.includes(b) && a !== b);
export type TemplateItem = {
  id: string;
  section: TemplateSection;
  title: string;
  body: string;
  order: number;
  required: boolean;
  includeWhen: IncludeWhen;
  /** Printed in bold, as some notices have to be. */
  bold?: boolean;
};
export type TemplateFees = {
  lateFee: string;
  graceDays: number;
  moveInFee: string;
  petDeposit: string;
  returnedPaymentFee?: string;
  keyFee?: string;
  /** The day rent is due, unless that is the 1st. */
  rentDueDay?: number;
  /** Leases start with pets allowed. */
  petsAllowed?: true;
};
/** Everything a manager edits, publishes and restores. */
export type TemplateContent = {
  name: string;
  /** Two-letter state this wording was written for; none for a general lease. */
  state: string | null;
  items: TemplateItem[];
  defaultFees: TemplateFees;
  /** Values every lease from this template shares, keyed by field. */
  values: Record<string, string>;
  /** Names a manager gave to fields of their own. */
  labels: Record<string, string>;
  /** Conflicts a manager looked at and set aside. */
  ignored: string[];
};
/** A published version. Leases made before state, values and labels existed do not have them. */
export type TemplateDefinition = Pick<TemplateContent, 'name' | 'items' | 'defaultFees'> &
  Partial<Pick<TemplateContent, 'state' | 'values' | 'labels' | 'ignored'>> & { id: string; version: number };
/** What one lease changes about a clause, or a whole clause when it has a section. */
export type TermOverride = {
  included?: boolean;
  title?: string;
  body?: string;
  bold?: boolean;
  section?: TemplateSection;
};
export type TermsContext = {
  leaseType: 'fixed' | 'month-to-month';
  petsAllowed: boolean;
  petFee: boolean;
  assignedParking: boolean;
  propertyType: 'SINGLE_UNIT' | 'MULTI_UNIT';
  tenantUtilities: string[];
  yearBuilt: number | null;
  balconyPatio?: boolean;
  sharedLaundry?: boolean;
  floodZone?: boolean;
  securityDeposit?: boolean;
  autoRenew?: boolean;
  prorated?: boolean;
  rentStartsLater?: boolean;
  /** Left out where it doesn't apply, so a lease that was sent before these reads the same. */
  proratedEnd?: boolean;
  proratedMoveOut?: boolean;
  lateFee?: boolean;
  returnedFee?: boolean;
  keyFee?: boolean;
  moveInFee?: boolean;
  landlordUtilities?: boolean;
  appliances?: boolean;
  landlordPhone?: boolean;
  values?: Record<string, string>;
};
export type ResolvedTerm = TemplateItem & {
  /** The wording with its fields still in it. */
  source: string;
  included: boolean;
  reason: string;
  edited: boolean;
  changed?: boolean;
};

/** "Electricity" reads as electricity inside a sentence; TV, HVAC and Wi-Fi keep their capitals. */
export const lower = (text: string) =>
  /^[A-Z][^A-Z]*$/.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text;
const positive = (value?: string) => Number(parseMoney(value ?? '') ?? 0) > 0;

/** The first rent due date on or after the start; the ledger charges full rent from there. */
function firstDueDate(start: Date, dueDay = 1): Date {
  const month = monthKey(start);
  return rentDueDate(start.getUTCDate() <= dueDay ? month : addMonths(month, 1), dueDay);
}

const periodText = ({ from, to }: Proration) => `${longDate(from)} through ${longDate(to)}`;
const centsText = ({ cents }: Proration) => amountText((cents / 100).toFixed(2));

/** What the lease's own steps say: which conditions hold, and the value of every lease field. */
export function contextFromDraft(draft: {
  leaseType: TermsContext['leaseType']; options: string[]; petDepositEnabled: boolean;
  assignedParking: boolean; propertyType: TermsContext['propertyType'];
  tenantUtilities: string[]; yearBuilt: number | null;
  balconyPatio?: boolean; sharedLaundry?: boolean; floodZone?: boolean;
  deposit?: string; monthlyRent?: string; rentDueDay?: number; startDate?: string; endDate?: string;
  prorateFirstMonth?: boolean; prorateLastMonth?: boolean; lateFee?: string; lateFeeEnabled?: boolean; graceDays?: number;
  moveInFeeEnabled?: boolean; moveInFee?: string; occupants?: string; petDeposit?: string;
  returnedPaymentFee?: string; keyFee?: string;
  landlordUtilities?: string[]; appliances?: string[];
  propertyAddress?: string; tenantNames?: string;
  lessorName?: string; lessorAddress?: string; lessorPhone?: string; lessorEmail?: string;
  renewalNoticeDays?: number; placeholderValues?: Record<string, string>;
}): TermsContext {
  const start = parseLeaseDate(draft.startDate ?? '');
  const end = parseLeaseDate(draft.endDate ?? '');
  const rent = parseMoney(draft.monthlyRent ?? '');
  // The days before the first due date: charged by the day, or free.
  const opening = start && rent
    ? prorateFirstMonth(start, toCents(rent), end ?? undefined, draft.rentDueDay)
    : null;
  const proration = draft.prorateFirstMonth ? opening : null;
  // Where the lease goes on, nobody knows its last day yet.
  const ends = draft.leaseType === 'fixed' && !draft.options.includes('auto-renew');
  const closing = start && end && rent && ends && draft.prorateLastMonth
    ? prorateLastMonth(start, toCents(rent), end, draft.rentDueDay)
    : null;
  const list = (items: string[] = []) => (items.length ? listText(items.map(lower)) : '');
  const lateFee = draft.lateFeeEnabled !== false && positive(draft.lateFee);
  const phone = draft.lessorPhone?.trim() ?? '';
  const values: Record<string, string> = {
    landlord_name: draft.lessorName ?? '', landlord_address: draft.lessorAddress ?? '',
    landlord_phone: phone, landlord_email: draft.lessorEmail ?? '',
    tenant_names: draft.tenantNames ?? '', property_address: draft.propertyAddress ?? '',
    monthly_rent: amountText(draft.monthlyRent),
    rent_due_day: draft.rentDueDay ? ordinal(draft.rentDueDay) : '',
    start_date: dateText(draft.startDate), end_date: dateText(draft.endDate),
    first_period: opening ? periodText(opening) : '',
    first_rent_date: start ? longDate(firstDueDate(start, draft.rentDueDay)) : '',
    prorated_rent: proration ? centsText(proration) : '',
    ...(closing ? { last_period: periodText(closing), last_rent: centsText(closing) } : {}),
    security_deposit: amountText(draft.deposit),
    late_fee: lateFee ? amountText(draft.lateFee) : '$0.00',
    grace_period_days: String(draft.graceDays ?? ''), occupants: draft.occupants?.trim() || 'none',
    move_in_fee: draft.moveInFeeEnabled ? amountText(draft.moveInFee) : '$0.00',
    pet_deposit: draft.petDepositEnabled ? amountText(draft.petDeposit) : '$0.00',
    nonrenewal_notice_days: String(draft.renewalNoticeDays ?? ''),
    returned_payment_fee: amountText(draft.returnedPaymentFee), key_fee: amountText(draft.keyFee),
    tenant_paid_utilities: list(draft.tenantUtilities),
    landlord_paid_utilities: list(draft.landlordUtilities), appliances: list(draft.appliances),
    owner_agent_name: draft.lessorName ?? '', owner_agent_address: draft.lessorAddress ?? '',
    lessor_notice_address: draft.lessorAddress ?? '', emergency_phone: phone,
    // Nobody can say a home is outside a flood area just because no one marked it.
    flood_zone_status: draft.floodZone ? 'in a flood hazard area' : '',
  };
  // A value the lease keeps somewhere else always comes from there, so the wording cannot say one
  // amount while the lease is set to another.
  const typed = Object.entries(draft.placeholderValues ?? {}).filter(([key, value]) => value.trim()
    && (VALUE_SOURCES[key]?.typed ?? !isLeaseField(key))
    && !(draft.floodZone && key === 'flood_zone_status'));
  return { leaseType: draft.leaseType, petsAllowed: draft.options.includes('pets-allowed'),
    petFee: draft.petDepositEnabled, assignedParking: draft.assignedParking,
    propertyType: draft.propertyType, tenantUtilities: draft.tenantUtilities, yearBuilt: draft.yearBuilt,
    balconyPatio: draft.balconyPatio, sharedLaundry: draft.sharedLaundry, floodZone: draft.floodZone,
    securityDeposit: positive(draft.deposit), autoRenew: draft.options.includes('auto-renew'),
    prorated: Boolean(proration), rentStartsLater: Boolean(opening && !proration),
    ...(closing ? { proratedEnd: true } : {}),
    ...(!ends && draft.prorateLastMonth ? { proratedMoveOut: true } : {}), lateFee, returnedFee: positive(draft.returnedPaymentFee),
    keyFee: positive(draft.keyFee), moveInFee: Boolean(draft.moveInFeeEnabled) && positive(draft.moveInFee),
    landlordUtilities: Boolean(draft.landlordUtilities?.length),
    appliances: Boolean(draft.appliances?.length), landlordPhone: Boolean(phone),
    values: { ...values, ...Object.fromEntries(typed) } };
}

/** When a clause belongs in a lease, in as few words as the control needs. */
export const CONDITION_LABELS: Record<IncludeWhen, string> = {
  ALWAYS: 'Always', FIXED_TERM: 'Fixed term', MONTH_TO_MONTH: 'Month-to-month',
  AUTO_RENEW: 'Continues monthly', NO_AUTO_RENEW: 'Ends on end date',
  PRORATED: 'Prorated first month', RENT_STARTS_LATER: 'Rent starts later',
  PRORATED_END: 'Prorated last month', PRORATED_MOVE_OUT: 'Prorated move-out month', LATE_FEE: 'Late fee', RETURNED_FEE: 'Returned payment fee',
  KEY_FEE: 'Key fee', MOVE_IN_FEE: 'Move-in fee', SECURITY_DEPOSIT: 'Security deposit',
  PETS_ALLOWED: 'Pets allowed', NO_PETS: 'No pets', PET_DEPOSIT: 'Pet deposit',
  ASSIGNED_PARKING: 'Assigned parking', TENANT_UTILITIES: 'Tenant pays utilities',
  LANDLORD_UTILITIES: 'Landlord pays utilities', APPLIANCES: 'Appliances provided',
  LANDLORD_PHONE: 'Landlord phone given', MULTI_UNIT: 'Multi-unit property',
  SINGLE_FAMILY: 'Single-family home', BALCONY_PATIO: 'Balcony or patio',
  SHARED_LAUNDRY: 'Shared laundry', FLOOD_ZONE: 'Flood zone', PRE_1978: 'Built before 1978',
};

/** "If pets allowed", for the tag beside a clause; nothing for one that is always there. */
export const conditionTag = (condition: IncludeWhen): string | null =>
  condition === 'ALWAYS' ? null : `If ${lower(CONDITION_LABELS[condition])}`;

export function conditionReason(condition: IncludeWhen, context: TermsContext): string | null {
  const because = (holds: boolean | undefined, reason: string) => (holds ? `Added because ${reason}` : null);
  const fixed = context.leaseType === 'fixed';
  switch (condition) {
    case 'ALWAYS': return 'Included by the template';
    case 'FIXED_TERM': return because(fixed, 'this is a fixed-term lease');
    case 'MONTH_TO_MONTH': return because(!fixed, 'this lease is month-to-month');
    case 'AUTO_RENEW': return because(fixed && context.autoRenew, 'the lease continues month to month');
    case 'NO_AUTO_RENEW': return because(fixed && !context.autoRenew, 'the lease ends on its end date');
    case 'PRORATED': return because(context.prorated, 'the first month is prorated');
    case 'RENT_STARTS_LATER': return because(context.rentStartsLater, 'rent starts on the first due date');
    case 'PRORATED_END': return because(context.proratedEnd, 'the last month is prorated');
    case 'PRORATED_MOVE_OUT': return because(context.proratedMoveOut, 'the month they move out is prorated');
    case 'LATE_FEE': return because(context.lateFee, 'a late fee is set');
    case 'RETURNED_FEE': return because(context.returnedFee, 'a returned payment fee is set');
    case 'KEY_FEE': return because(context.keyFee, 'a key fee is set');
    case 'MOVE_IN_FEE': return because(context.moveInFee, 'a move-in fee is set');
    case 'SECURITY_DEPOSIT': return because(context.securityDeposit, 'a security deposit is set');
    case 'PETS_ALLOWED': return because(context.petsAllowed || context.petFee, 'pets are allowed or a pet fee is set');
    case 'NO_PETS': return because(!context.petsAllowed && !context.petFee, 'pets are not allowed');
    case 'PET_DEPOSIT': return because(context.petFee, 'a pet deposit is set');
    case 'ASSIGNED_PARKING': return because(context.assignedParking, 'parking is assigned');
    case 'TENANT_UTILITIES': return because(context.tenantUtilities.length > 0, `the tenant pays ${context.tenantUtilities.join(', ')}`);
    case 'LANDLORD_UTILITIES': return because(context.landlordUtilities, 'the landlord pays utilities');
    case 'APPLIANCES': return because(context.appliances, 'appliances are provided');
    case 'LANDLORD_PHONE': return because(context.landlordPhone, 'the landlord gave a phone number');
    case 'MULTI_UNIT': return because(context.propertyType === 'MULTI_UNIT', 'this is a multi-unit property');
    case 'SINGLE_FAMILY': return because(context.propertyType === 'SINGLE_UNIT', 'this is a single-family home');
    case 'BALCONY_PATIO': return because(context.balconyPatio, 'the unit has a balcony or patio');
    case 'SHARED_LAUNDRY': return because(context.sharedLaundry, 'the property has shared laundry');
    case 'FLOOD_ZONE': return because(context.floodZone, 'the property is in a flood zone');
    case 'PRE_1978': return because(context.yearBuilt !== null && context.yearBuilt < 1978, 'the home was built before 1978');
  }
}

/** The lease's own value for a field, else the template's; undefined while it is a blank. */
export const fieldValue = (
  key: string,
  context: Pick<TermsContext, 'values'>,
  definition?: Pick<TemplateDefinition, 'values'> | null,
): string | undefined =>
  context.values?.[key]?.trim() || definition?.values?.[key]?.trim() || undefined;

export function resolveTerms(
  definition: TemplateDefinition,
  context: TermsContext,
  overrides: Record<string, TermOverride> = {},
  previous: TemplateItem[] = [],
): ResolvedTerm[] {
  const source = [...definition.items];
  for (const [id, override] of Object.entries(overrides)) {
    if (source.some((item) => item.id === id) || !override.section) continue;
    source.push({ id, section: override.section, title: override.title ?? '', body: override.body ?? '',
      order: source.length, required: false, includeWhen: 'ALWAYS' });
  }
  return source.sort((a, b) => a.order - b.order).map((item) => {
    const override = overrides[item.id] ?? {};
    const reason = conditionReason(item.includeWhen, context);
    const included = override.included ?? Boolean(reason);
    const title = override.title ?? item.title;
    const sourceBody = override.body ?? (item.includeWhen === 'TENANT_UTILITIES' && !item.body.includes('{{tenant_paid_utilities}}') && context.tenantUtilities.length
      ? `The tenant will arrange and pay for ${context.tenantUtilities.join(', ')} and keep those services active during the tenancy.`
      : item.body);
    const body = fillWording(sourceBody, (key) => fieldValue(key, context, definition));
    const old = previous.find((entry) => entry.id === item.id);
    const bold = override.bold ?? item.bold;
    return { ...item, bold: bold || undefined, title, body, source: sourceBody, included,
      reason: override.included !== undefined ? 'Selected manually' : reason ?? 'Condition is not met',
      edited: override.title !== undefined || override.body !== undefined || Boolean(override.section)
        || Boolean(bold) !== Boolean(item.bold),
      changed: previous.length > 0 && (Boolean(old) !== included || (old && (old.title !== title || old.body !== body))),
    };
  });
}

/** Fields an included term still needs before the lease can be sent, in reading order. */
export const missingFields = (terms: ResolvedTerm[]): string[] => [
  ...new Set(terms.filter((term) => term.included).flatMap((term) => fieldsIn(term.body))),
];

export function createTermsSnapshot(
  definition: TemplateDefinition,
  context: TermsContext,
  overrides: Record<string, TermOverride> = {},
) {
  const items = resolveTerms(definition, context, overrides)
    .filter((item) => item.included)
    .map(({ id, section, title, body, order, required, includeWhen, bold }) =>
      ({ id, section, title, body, order, required, includeWhen, ...(bold ? { bold } : {}) }));
  return {
    template: { ...definition, defaultFees: { ...definition.defaultFees },
      ...(definition.values ? { values: { ...definition.values } } : {}),
      items: definition.items.map((item) => ({ ...item })) },
    context: { ...context, tenantUtilities: [...context.tenantUtilities], values: { ...context.values } },
    items,
    overrides: Object.fromEntries(Object.entries(overrides).map(([id, value]) => [id, { ...value }])),
  };
}

const item = (id: string, section: TemplateSection, title: string, body: string, includeWhen: IncludeWhen = 'ALWAYS', required = false, order = 0): TemplateItem =>
  ({ id, section, title, body, order, required, includeWhen });

/** Original product copy. Managers must still review local law and the facts of each property. */
export const STANDARD_ITEMS: TemplateItem[] = [
  item('residential-use', 'CLAUSE', 'Residential use', 'Use the home as a residence. Ask the manager before using it for a business or short-term rental.', 'ALWAYS', true, 0),
  item('deposit', 'CLAUSE', 'Security deposit', 'Pay the deposit shown in the rent section before move-in. The manager will handle and return it under applicable law.', 'ALWAYS', true, 1),
  item('access', 'CLAUSE', 'Access for repairs', 'The manager may enter for repairs or inspection after giving the notice required by law, except in an emergency.', 'ALWAYS', true, 2),
  item('early-termination', 'CLAUSE', 'Ending a fixed term early', 'A request to leave before the end date must be made in writing. Any amount owed is determined by this agreement and applicable law.', 'FIXED_TERM', false, 3),
  item('monthly-notice', 'CLAUSE', 'Month-to-month notice', 'Either party may end a month-to-month tenancy by giving the written notice required by local law.', 'MONTH_TO_MONTH', false, 4),
  item('pet-agreement', 'CLAUSE', 'Approved pets', 'Only pets approved in writing may live in the home. The tenant must follow the pet agreement and pay any stated pet charge.', 'PETS_ALLOWED', false, 5),
  item('no-pets', 'CLAUSE', 'No pets', 'Pets may not live in the home without the manager’s written approval. Service and assistance animals are handled under applicable law.', 'NO_PETS', false, 6),
  item('utilities', 'CLAUSE', 'Tenant-paid utilities', 'The tenant will arrange and pay for the utilities listed in this lease, and keep those services active during the tenancy.', 'TENANT_UTILITIES', false, 7),
  item('quiet-hours', 'RULE', 'Quiet hours', 'Keep noise low from 10 pm to 7 am so neighbors can rest.', 'MULTI_UNIT', false, 8),
  item('shared-areas', 'RULE', 'Shared areas', 'Keep hallways and shared spaces clear, clean, and available for all residents.', 'MULTI_UNIT', false, 9),
  item('trash', 'RULE', 'Trash and recycling', 'Use the property’s marked bins and follow the posted collection schedule.', 'MULTI_UNIT', false, 10),
  item('yard', 'RULE', 'Yard care', 'Keep the yard tidy and follow the maintenance duties listed for this home.', 'SINGLE_FAMILY', false, 11),
  item('parking', 'RULE', 'Assigned parking', 'Park only in the spaces assigned to this home. Ask the manager before using another space.', 'ASSIGNED_PARKING', false, 12),
  item('alterations', 'RULE', 'Changes to the home', 'Get written approval before painting, changing locks, or installing fixtures.', 'ALWAYS', false, 13),
  item('lead-paint', 'DISCLOSURE', 'Lead-based paint', 'For a home built before 1978, review the separate lead-based paint disclosure and required information before signing.', 'PRE_1978', true, 14),
  item('alarms', 'DISCLOSURE', 'Smoke and carbon monoxide alarms', 'The tenant will tell the manager promptly if an alarm needs service.', 'ALWAYS', false, 15),
];

export const STANDARD_FEES: TemplateFees = { lateFee: '75', graceDays: 5, moveInFee: '', petDeposit: '', returnedPaymentFee: '', keyFee: '' };
