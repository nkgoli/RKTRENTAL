/**
 * The blanks a lease can contain. Wording stores them as {{key}}; people only ever see the label
 * or the value, never the key.
 */
export type FieldGroup = 'Parties' | 'Term' | 'Rent & fees' | 'Home' | 'Local rules' | 'House rules';

export type LeaseField = {
  key: string;
  label: string;
  group: FieldGroup;
  /** lease: filled from the lease's own steps. template: one value for every lease, or asked each time. */
  source: 'lease' | 'template';
  /** Stands in for the real value when a template is previewed. */
  sample: string;
  /** Still understood in older wording, but no longer offered for new wording. */
  legacy?: boolean;
};

const lease = (key: string, label: string, group: FieldGroup, sample: string, legacy = false): LeaseField =>
  ({ key, label, group, sample, source: 'lease', ...(legacy ? { legacy } : {}) });
const shared = (key: string, label: string, group: FieldGroup, sample: string, legacy = false): LeaseField =>
  ({ key, label, group, sample, source: 'template', ...(legacy ? { legacy } : {}) });

export const LEASE_FIELDS: LeaseField[] = [
  lease('landlord_name', 'Landlord name', 'Parties', 'Harbor Homes LLC'),
  lease('landlord_address', 'Landlord address', 'Parties', '100 Main Street, Suite 2'),
  lease('landlord_phone', 'Landlord phone', 'Parties', '(555) 010-0100'),
  lease('landlord_email', 'Landlord email', 'Parties', 'office@example.com'),
  lease('tenant_names', 'Tenant names', 'Parties', 'Alex Rivera and Sam Chen'),
  lease('occupants', 'Occupants', 'Parties', 'Jamie Rivera'),

  lease('start_date', 'Start date', 'Term', 'March 1, 2027'),
  lease('end_date', 'End date', 'Term', 'February 29, 2028'),
  lease('nonrenewal_notice_days', 'Renewal notice days', 'Term', '60'),

  lease('monthly_rent', 'Monthly rent', 'Rent & fees', '$1,775.00'),
  lease('rent_due_day', 'Rent due day', 'Rent & fees', '1st'),
  lease('first_period', 'First rent period', 'Rent & fees', 'March 15, 2027 through March 31, 2027'),
  lease('prorated_rent', 'Prorated rent', 'Rent & fees', '$973.39'),
  lease('first_rent_date', 'First rent date', 'Rent & fees', 'April 1, 2027'),
  lease('last_period', 'Last rent period', 'Rent & fees', 'March 1, 2028 through March 14, 2028'),
  lease('last_rent', 'Last rent', 'Rent & fees', '$801.61'),
  lease('security_deposit', 'Security deposit', 'Rent & fees', '$1,775.00'),
  lease('move_in_fee', 'Move-in fee', 'Rent & fees', '$150.00'),
  lease('pet_deposit', 'Pet deposit', 'Rent & fees', '$250.00'),
  lease('late_fee', 'Late fee', 'Rent & fees', '$75.00'),
  lease('grace_period_days', 'Grace period days', 'Rent & fees', '5'),
  lease('returned_payment_fee', 'Returned payment fee', 'Rent & fees', '$25.00'),
  lease('key_fee', 'Key fee', 'Rent & fees', '$50.00'),

  lease('property_address', 'Property address', 'Home', '25 Oak Avenue, Unit 3A'),
  lease('approved_pets', 'Approved pets', 'Home', 'one cat'),
  lease('parking_spaces', 'Parking spaces', 'Home', '14 and 15'),
  lease('appliances', 'Appliances', 'Home', 'refrigerator, stove and dishwasher'),
  lease('tenant_paid_utilities', 'Tenant-paid utilities', 'Home', 'electricity and internet'),
  lease('landlord_paid_utilities', 'Landlord-paid utilities', 'Home', 'water and trash'),

  shared('deposit_return_period', 'Deposit returned within', 'Local rules', '30 days'),
  shared('entry_notice', 'Notice before entry', 'Local rules', 'at least 24 hours’ notice'),
  shared('landlord_notice_period', 'Landlord’s notice to end', 'Local rules', '30 days'),
  shared('tenant_notice_period', 'Tenant’s notice to end', 'Local rules', '30 days'),
  shared('move_in_report_days', 'Days to report damage', 'Local rules', '7'),
  shared('deposit_institution', 'Bank holding the deposit', 'Local rules', 'First Community Bank'),
  shared('deposit_account', 'Deposit account number', 'Local rules', '000123456'),
  shared('landlord_tax_id', 'Excise tax number', 'Local rules', 'GE-000-000-0000-01'),

  shared('move_in_fee_purpose', 'What the move-in fee pays for', 'Home', 'new locks and cleaning'),
  shared('flood_zone_status', 'Flood zone status', 'Home', 'not in a flood hazard area'),
  shared('flood_history', 'Past flooding', 'Home', 'none'),
  shared('mold_history', 'Past mold', 'Home', 'none'),
  shared('sprinkler_status', 'Fire sprinklers', 'Home', 'none'),

  shared('possession_grace_days', 'Possession delay limit (days)', 'House rules', '14'),
  shared('guest_max_days', 'Guest stay limit (days)', 'House rules', '14'),
  shared('liability_coverage', 'Insurance coverage', 'House rules', '$100,000'),
  shared('smoke_free_distance', 'Smoke-free distance (feet)', 'House rules', '25'),
  shared('grill_distance', 'Grill distance (feet)', 'House rules', '10'),
  shared('quiet_hours', 'Quiet hours', 'House rules', '10:00 p.m. to 7:00 a.m.'),
  shared('early_termination_notice_days', 'Early move-out notice (days)', 'House rules', '60'),
  shared('early_termination_fee', 'Early move-out fee', 'House rules', 'two months’ rent'),

  // Used by earlier templates and by leases made from them.
  lease('owner_agent_name', 'Landlord or agent name', 'Parties', 'Harbor Homes LLC', true),
  lease('owner_agent_address', 'Landlord or agent address', 'Parties', '100 Main Street, Suite 2', true),
  lease('lessor_notice_address', 'Landlord notice address', 'Parties', '100 Main Street, Suite 2', true),
  lease('emergency_phone', 'Emergency phone', 'Parties', '(555) 010-0100', true),
  shared('pet_rent', 'Monthly pet rent', 'House rules', '$35.00', true),
  shared('monthly_notice_days', 'Month-to-month notice (days)', 'Local rules', '30', true),
  shared('entry_notice_hours', 'Entry notice (hours)', 'Local rules', '24', true),
  shared('bed_bug_lookback_months', 'Bed bug history (months)', 'Local rules', '12', true),
  shared('abandonment_days', 'Abandonment period (days)', 'Local rules', '14', true),
  shared('filter_change_months', 'Filter change (months)', 'House rules', '3', true),
  shared('key_count', 'Number of keys', 'House rules', '2', true),
  shared('holdover_daily_rate', 'Holdover daily rate', 'House rules', '$75.00', true),
  shared('aquarium_gallons', 'Aquarium limit (gallons)', 'House rules', '30', true),
  shared('moving_hours', 'Moving hours', 'House rules', '9:00 a.m. to 6:00 p.m.', true),
  shared('lockout_fee', 'Lockout fee', 'House rules', '$50.00', true),
];

const byKey = new Map(LEASE_FIELDS.map((field) => [field.key, field]));

export const knownField = (key: string): LeaseField | undefined => byKey.get(key);

/** Filled by the lease itself, so a template never asks for a value. */
export const isLeaseField = (key: string): boolean => byKey.get(key)?.source === 'lease';

/** Values that follow local law; the editor lists these first. */
export const LOCAL_RULE_KEYS = LEASE_FIELDS.filter(
  (field) => field.group === 'Local rules' && !field.legacy,
).map((field) => field.key);

/** "Monthly rent" for monthly_rent; a field a manager made keeps the name they typed. */
export function fieldLabel(key: string, labels?: Record<string, string>): string {
  const named = labels?.[key]?.trim() || byKey.get(key)?.label;
  if (named) return named;
  const words = key.replaceAll('_', ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** The stored key for a typed field name, or '' when it has nothing usable in it. */
export function fieldKey(name: string): string {
  const key = name
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^[_0-9]+|_+$/g, '')
    .slice(0, 48)
    .replace(/_+$/, '');
  return key;
}

const TOKEN_SOURCE = '\\{\\{([a-z][a-z0-9_]*)\\}\\}';

export type WordingPart = { text: string } | { key: string };

/** Wording as plain text and fields, in order. */
export function splitWording(body: string): WordingPart[] {
  const parts: WordingPart[] = [];
  let last = 0;
  for (const match of body.matchAll(new RegExp(TOKEN_SOURCE, 'g'))) {
    if (match.index > last) parts.push({ text: body.slice(last, match.index) });
    parts.push({ key: match[1] });
    last = match.index + match[0].length;
  }
  if (last < body.length) parts.push({ text: body.slice(last) });
  return parts;
}

/** Field keys in the order they first appear. */
export const fieldsIn = (body: string): string[] => [
  ...new Set(splitWording(body).flatMap((part) => ('key' in part ? [part.key] : []))),
];

/** Replaces each field that has a value and leaves the rest in place. */
export const fillWording = (body: string, value: (key: string) => string | undefined): string =>
  body.replace(new RegExp(TOKEN_SOURCE, 'g'), (token, key: string) => value(key)?.trim() || token);

/** Wording from before leases said Tenant and Landlord. */
export const usesOldPartyNames = (text: string): boolean => /\bless(?:or|ee)s?\b/i.test(text);

export function modernPartyNames(text: string): string {
  const swap = (from: string, to: string) => (out: string) =>
    out
      .replace(new RegExp(`\\b${from}`, 'g'), to)
      .replace(new RegExp(`\\b${from.toLowerCase()}`, 'g'), to.toLowerCase())
      .replace(new RegExp(`\\b${from.toUpperCase()}`, 'g'), to.toUpperCase());
  return swap('Lessor', 'Landlord')(swap('Lessee', 'Tenant')(text));
}
