import { extrasFrom } from '@/lib/ledger/extras';
import { addressText } from './format';
import { LIMITS, cleanContent } from './template-content';
import {
  SECTIONS,
  type TemplateDefinition,
  type TemplateItem,
  type TemplateSection,
  type TermOverride,
} from './templates';
import { STEP, STEP_COUNT, emptyDraft, type WizardDraft } from './types';
import { withResolvedEnd } from './validation';
import { VALUE_SOURCES } from './value-sources';

/** Reading and repairing drafts. Nothing here touches the database. */

const record = (raw: unknown): Record<string, unknown> =>
  raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
const str = (value: unknown, fallback = '') => (typeof value === 'string' ? value : fallback);
const bool = (value: unknown, fallback = false) => (typeof value === 'boolean' ? value : fallback);
const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : [];
const int = (value: unknown, fallback: number) => {
  const n = typeof value === 'string' && value.trim() ? Number(value) : value;
  return typeof n === 'number' && Number.isInteger(n) ? n : fallback;
};

const OPTIONS = ['auto-renew', 'pets-allowed'];

/**
 * Keeps choices that depend on each other in step: the end date follows the term, there is no pet
 * deposit without pets, and one party pays for each utility.
 */
export function settle(draft: WizardDraft): WizardDraft {
  const next = withResolvedEnd(draft);
  const { tenantUtilities, landlordUtilities } = next;
  return {
    ...next,
    petDepositEnabled: next.petDepositEnabled && next.options.includes('pets-allowed'),
    landlordUtilities: landlordUtilities.filter((utility) => !tenantUtilities.includes(utility)),
  };
}

function templateFrom(raw: unknown): TemplateDefinition | null {
  const { id, version } = record(raw);
  return typeof id === 'string' && id
    ? { ...cleanContent(raw), id: id.slice(0, 120), version: int(version, 1) }
    : null;
}

const overridesFrom = (raw: unknown): Record<string, TermOverride> =>
  Object.fromEntries(
    Object.entries(record(raw))
      .slice(0, LIMITS.items * 4)
      .flatMap(([id, value]): [string, TermOverride][] => {
        const { included, title, body, bold, section } = record(value);
        const override: TermOverride = {
          ...(typeof included === 'boolean' ? { included } : {}),
          ...(typeof title === 'string' ? { title: title.slice(0, LIMITS.title * 2) } : {}),
          ...(typeof body === 'string' ? { body: body.slice(0, LIMITS.body * 5) } : {}),
          ...(typeof bold === 'boolean' ? { bold } : {}),
          ...(SECTIONS.includes(section as TemplateSection)
            ? { section: section as TemplateSection }
            : {}),
        };
        return Object.keys(override).length ? [[id.slice(0, 160), override]] : [];
      }),
  );

/**
 * Before the agreement was one document, some wording and choices sat beside it. Whatever a manager
 * typed or picked there becomes part of the document.
 */
function upgraded(draft: WizardDraft, raw: Record<string, unknown>): WizardDraft {
  const next: WizardDraft = { ...draft, termOverrides: { ...draft.termOverrides } };
  // Contact details and fees used to be typed into the wording; each has its own field now.
  for (const [key, { text }] of Object.entries(VALUE_SOURCES)) {
    const typed = draft.placeholderValues[key]?.trim();
    if (text && typed && !next[text].trim()) next[text] = typed;
  }
  const add = (id: string, section: TemplateSection, title: string, body: string) => {
    if (body.trim() && !next.termOverrides[id])
      next.termOverrides[id] = { section, included: true, title, body: body.trim() };
  };
  add('custom-terms', 'CLAUSE', 'Additional terms', str(raw.customClause));
  add('custom-rules', 'RULE', 'Additional rules', str(raw.customRules));
  if (
    strings(raw.options).includes('subletting') &&
    draft.template &&
    !draft.template.items.some((item) => /\bsublet/i.test(`${item.title} ${item.body}`))
  )
    add(
      'custom-subletting',
      'CLAUSE',
      'Subletting',
      'Tenant may sublet the Premises only with Landlord’s written consent.',
    );
  // A pet deposit used to switch the pet terms on by itself.
  if (draft.petDepositEnabled && !draft.options.includes('pets-allowed'))
    next.options = [...draft.options, 'pets-allowed'];
  return next;
}

/** Rebuilds a draft from untrusted JSON (a client payload or a stored row), filling gaps with defaults. */
export function coerceDraft(raw: unknown): WizardDraft {
  const r = record(raw);
  const d = emptyDraft();
  const text = (key: keyof WizardDraft) => str(r[key], d[key] as string);
  const flag = (key: keyof WizardDraft) => bool(r[key], d[key] as boolean);
  const draft: WizardDraft = {
    flow: 2,
    unitId: text('unitId'),
    propertyAddress: text('propertyAddress'),
    propertyState: text('propertyState'),
    tenantNames: text('tenantNames'),
    propertyType: r.propertyType === 'SINGLE_UNIT' ? 'SINGLE_UNIT' : 'MULTI_UNIT',
    yearBuilt: int(r.yearBuilt, 0) || null,
    tenantIds: strings(r.tenantIds),
    primaryTenantId: text('primaryTenantId'),
    occupants: text('occupants'),
    lessorName: text('lessorName'),
    lessorAddress: text('lessorAddress'),
    lessorPhone: text('lessorPhone'),
    lessorEmail: text('lessorEmail'),
    leaseType: 'fixed',
    startDate: text('startDate'),
    endDate: '',
    endOption:
      r.endOption === 'month-to-month' || r.endOption === 'custom' ? r.endOption : 'full-year',
    customEndDate: text('customEndDate'),
    renewalNoticeDays: int(r.renewalNoticeDays, d.renewalNoticeDays),
    monthlyRent: text('monthlyRent'),
    rentDueDay: int(r.rentDueDay, d.rentDueDay),
    extras: extrasFrom(r.extras),
    prorateFirstMonth: flag('prorateFirstMonth'),
    // One switch was for both ends before.
    prorateLastMonth: bool(r.prorateLastMonth, flag('prorateFirstMonth')),
    deposit: text('deposit'),
    heldDeposit: text('heldDeposit'),
    heldPetDeposit: text('heldPetDeposit'),
    lateFeeEnabled: flag('lateFeeEnabled'),
    lateFee: text('lateFee'),
    graceDays: int(r.graceDays, d.graceDays),
    moveInFeeEnabled: flag('moveInFeeEnabled'),
    moveInFee: text('moveInFee'),
    petDepositEnabled: flag('petDepositEnabled'),
    petDeposit: text('petDeposit'),
    returnedPaymentFee: text('returnedPaymentFee'),
    keyFee: text('keyFee'),
    options: OPTIONS.filter((option) => strings(r.options).includes(option)),
    assignedParking: flag('assignedParking'),
    tenantUtilities: strings(r.tenantUtilities),
    landlordUtilities: strings(r.landlordUtilities),
    appliances: strings(r.appliances),
    balconyPatio: flag('balconyPatio'),
    sharedLaundry: flag('sharedLaundry'),
    floodZone: flag('floodZone'),
    template: templateFrom(r.template),
    placeholderValues: cleanContent({ values: r.placeholderValues }).values,
    termOverrides: overridesFrom(r.termOverrides),
    renewalTerms: Array.isArray(r.renewalTerms)
      ? cleanContent({ items: r.renewalTerms }).items
      : [],
    ignored: cleanContent({ ignored: r.ignored }).ignored,
  };
  return settle(r.flow === 2 ? draft : upgraded(draft, r));
}

const clamp = (step: number) => Math.min(STEP_COUNT - 1, Math.max(0, Math.trunc(step) || 0));

const { term, rent, people, details, agreement, review } = STEP;
/** The ten steps drafts were saved with before. */
const EARLIER = [
  term,
  rent,
  people,
  details,
  agreement,
  agreement,
  agreement,
  agreement,
  people,
  review,
];
const EARLIER_FURTHEST = [
  term,
  rent,
  people,
  details,
  agreement,
  agreement,
  agreement,
  agreement,
  agreement,
  review,
];

/** Where a saved draft picks up, whichever steps it was saved with. */
export function savedSteps(
  raw: unknown,
  saved: { step: number; furthestStep: number },
): { step: number; furthestStep: number } {
  const current = record(raw).flow === 2;
  const step = clamp(current ? saved.step : (EARLIER[saved.step] ?? 0));
  const furthestStep = clamp(
    current ? saved.furthestStep : (EARLIER_FURTHEST[saved.furthestStep] ?? 0),
  );
  return { step, furthestStep: Math.max(step, furthestStep) };
}

export const clampStep = clamp;

type Home = {
  id: string;
  number: string;
  isImplicit: boolean;
  property: {
    street: string;
    city: string;
    state: string;
    postalCode: string;
    type: string;
    yearBuilt: number | null;
  };
};

/** What the lease says about the home, straight from its record. */
export const homeFields = (unit: Home) => ({
  unitId: unit.id,
  propertyAddress: addressText(unit.property, unit.isImplicit ? null : unit.number),
  propertyState: unit.property.state,
  propertyType:
    unit.property.type === 'SINGLE_UNIT' ? ('SINGLE_UNIT' as const) : ('MULTI_UNIT' as const),
  yearBuilt: unit.property.yearBuilt,
});

/** What can be read back from a lease's stored terms when there is no draft behind them. */
export function fieldsFromTerms(termsSnapshot: unknown): Partial<WizardDraft> {
  const context = record(record(termsSnapshot).context);
  const values = record(context.values);
  return {
    options: OPTIONS.filter((option) =>
      option === 'auto-renew' ? context.autoRenew !== false : context.petsAllowed === true,
    ),
    assignedParking: bool(context.assignedParking),
    tenantUtilities: strings(context.tenantUtilities),
    balconyPatio: bool(context.balconyPatio),
    sharedLaundry: bool(context.sharedLaundry),
    floodZone: bool(context.floodZone),
    lessorName: str(values.landlord_name) || str(values.owner_agent_name),
    lessorAddress: str(values.landlord_address) || str(values.owner_agent_address),
    lessorPhone: str(values.landlord_phone) || str(values.emergency_phone),
    lessorEmail: str(values.landlord_email),
  };
}

/** The terms a signed or active lease holds, in the order they read. */
export const snapshotTerms = (termsSnapshot: unknown): TemplateItem[] => {
  const { items } = record(termsSnapshot);
  return Array.isArray(items) ? cleanContent({ items }).items : [];
};
