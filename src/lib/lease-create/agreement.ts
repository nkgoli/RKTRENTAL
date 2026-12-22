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

/**
 * Clauses that say what the lease charges or how long it runs. They come and go with the setting,
 * so removing one by hand would leave the lease silent about something it still does.
 */
export const SETTING_STEP: Partial<Record<IncludeWhen, number>> = {
  FIXED_TERM: STEP.term,
  MONTH_TO_MONTH: STEP.term,
  AUTO_RENEW: STEP.term,
  NO_AUTO_RENEW: STEP.term,
  PRORATED: STEP.rent,
  RENT_STARTS_LATER: STEP.rent,
  LATE_FEE: STEP.rent,
  RETURNED_FEE: STEP.rent,
  KEY_FEE: STEP.rent,
  MOVE_IN_FEE: STEP.rent,
  SECURITY_DEPOSIT: STEP.rent,
  PET_DEPOSIT: STEP.details,
};
