import { leaseConflicts, type Conflict } from './conflicts';
import {
  contextFromDraft,
  missingFields,
  resolveTerms,
  type IncludeWhen,
  type ResolvedTerm,
  type TermsContext,
} from './templates';
import { STEP, type WizardDraft } from './types';

export type Agreement = {
  context: TermsContext;
  /** Every clause of the template and of this lease; `included` marks the ones that apply. */
  terms: ResolvedTerm[];
  /** Fields that still need a value, in reading order. */
  blanks: string[];
  conflicts: Conflict[];
};

/** The agreement a draft makes right now, and what is left to settle in it. */
export function agreementOf(draft: WizardDraft): Agreement | null {
  const { template } = draft;
  if (!template) return null;
  const context = contextFromDraft(draft);
  const terms = resolveTerms(template, context, draft.termOverrides, draft.renewalTerms);
  return {
    context,
    terms,
    blanks: missingFields(terms),
    conflicts: leaseConflicts(terms, context, {
      values: template.values,
      ignored: [...(template.ignored ?? []), ...draft.ignored],
    }),
  };
}

/** Where the answer that puts a clause in the lease is given. */
export const SETTING_STEP: Partial<Record<IncludeWhen, number>> = {
  FIXED_TERM: STEP.term,
  MONTH_TO_MONTH: STEP.term,
  AUTO_RENEW: STEP.term,
  NO_AUTO_RENEW: STEP.term,
  PRORATED: STEP.rent,
  RENT_STARTS_LATER: STEP.rent,
  PRORATED_END: STEP.rent,
  PRORATED_MOVE_OUT: STEP.rent,
  LATE_FEE: STEP.rent,
  RETURNED_FEE: STEP.rent,
  KEY_FEE: STEP.rent,
  MOVE_IN_FEE: STEP.rent,
  SECURITY_DEPOSIT: STEP.rent,
  PET_DEPOSIT: STEP.details,
  PETS_ALLOWED: STEP.details,
  NO_PETS: STEP.details,
  ASSIGNED_PARKING: STEP.details,
  TENANT_UTILITIES: STEP.details,
  LANDLORD_UTILITIES: STEP.details,
  APPLIANCES: STEP.details,
  BALCONY_PATIO: STEP.details,
  SHARED_LAUNDRY: STEP.details,
  FLOOD_ZONE: STEP.details,
};

/**
 * Clauses that say what the lease charges or how long it runs. They come and go with the answer,
 * so removing one by hand would leave the lease silent about something it still does.
 */
const KEPT: ReadonlySet<IncludeWhen> = new Set<IncludeWhen>([
  'FIXED_TERM',
  'MONTH_TO_MONTH',
  'AUTO_RENEW',
  'NO_AUTO_RENEW',
  'PRORATED',
  'RENT_STARTS_LATER',
  'PRORATED_END',
  'PRORATED_MOVE_OUT',
  'LATE_FEE',
  'RETURNED_FEE',
  'KEY_FEE',
  'MOVE_IN_FEE',
  'SECURITY_DEPOSIT',
  'PET_DEPOSIT',
]);

export const isRemovable = (term: Pick<ResolvedTerm, 'required' | 'includeWhen'>): boolean =>
  !term.required && !KEPT.has(term.includeWhen);
