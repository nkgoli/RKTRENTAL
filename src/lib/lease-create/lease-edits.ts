import type { Agreement } from './agreement';
import { withLeaseField, type Conflict } from './conflicts';
import { settle } from './draft-model';
import { startingFees } from './fees';
import { optionalDisclosures, type ReadyClause } from './state-leases';
import { clauseSuggestions, clauseWithField, isSlug, type ClauseSuggestion } from './template-edits';
import {
  conditionReason,
  type TemplateDefinition,
  type TemplateSection,
  type TermOverride,
} from './templates';
import type { WizardDraft } from './types';
import { stateCode } from './us-states';
import { withLeaseValue, withPets } from './value-sources';

/** Every change one lease can make to its wording. Each returns a new draft, or the same one unchanged. */

const without = <T extends object, K extends keyof T>(value: T, ...keys: K[]): Omit<T, K> =>
  Object.fromEntries(
    Object.entries(value).filter(([key]) => !keys.includes(key as K)),
  ) as Omit<T, K>;

const templateItem = (draft: WizardDraft, id: string) =>
  draft.template?.items.find((item) => item.id === id);

/** Keeps only what differs from the template, so an edit that is taken back leaves nothing behind. */
function withOverride(draft: WizardDraft, id: string, change: TermOverride): WizardDraft {
  const item = templateItem(draft, id);
  const same = (key: keyof TermOverride) =>
    change[key] === undefined ||
    (item !== undefined &&
      ((key === 'title' && change.title === item.title) ||
        (key === 'body' && change.body === item.body) ||
        (key === 'bold' && Boolean(change.bold) === Boolean(item.bold))));
  const next = Object.fromEntries(
    Object.entries(change).filter(([key]) => !same(key as keyof TermOverride)),
  ) as TermOverride;
  const before = draft.termOverrides[id] ?? {};
  const keys = new Set([...Object.keys(before), ...Object.keys(next)]) as Set<keyof TermOverride>;
  if ([...keys].every((key) => before[key] === next[key])) return draft;
  return {
    ...draft,
    termOverrides: Object.keys(next).length
      ? { ...draft.termOverrides, [id]: next }
      : without(draft.termOverrides, id),
  };
}

export const updateTerm = (
  draft: WizardDraft,
  id: string,
  patch: Pick<TermOverride, 'title' | 'body' | 'bold'>,
): WizardDraft => withOverride(draft, id, { ...draft.termOverrides[id], ...patch });

/** Back to the template's wording. */
export const resetTerm = (draft: WizardDraft, id: string): WizardDraft =>
  templateItem(draft, id)
    ? withOverride(draft, id, without(draft.termOverrides[id] ?? {}, 'title', 'body', 'bold'))
    : draft;

/** The whole lease as its template has it, without what was added, edited or removed here. */
export const resetTerms = (draft: WizardDraft): WizardDraft => ({ ...draft, termOverrides: {} });

/** Puts back a clause that was removed from this lease. */
export const restoreTerm = (draft: WizardDraft, id: string): WizardDraft =>
  templateItem(draft, id)
    ? withOverride(draft, id, without(draft.termOverrides[id] ?? {}, 'included'))
    : draft;

const termIds = (draft: WizardDraft) => [
  ...(draft.template?.items.map((item) => item.id) ?? []),
  ...Object.keys(draft.termOverrides),
];

/** The clause a state's notice stands in for: a home that is exempt does not also state the limit. */
function stoodInFor(draft: WizardDraft, id: string): string | undefined {
  const state = stateCode(id.split('.').pop()!.slice(0, 2));
  const replaces =
    state && optionalDisclosures(state).find((notice) => isSlug(id, notice.id))?.replaces;
  return replaces ? termIds(draft).find((other) => isSlug(other, replaces)) : undefined;
}

export function removeTerm(draft: WizardDraft, id: string): WizardDraft {
  const override = draft.termOverrides[id];
  if (templateItem(draft, id)) return withOverride(draft, id, { ...override, included: false });
  if (!override) return draft;
  const next = { ...draft, termOverrides: without(draft.termOverrides, id) };
  const back = stoodInFor(draft, id);
  return back ? restoreTerm(next, back) : next;
}

/** Adds a clause to this lease only, in the place of the one it cannot stand beside. */
export function addTerm(draft: WizardDraft, ready: Omit<ReadyClause, 'required' | 'includeWhen'>) {
  const { id, section, title, body, bold, replaces } = ready;
  const next: WizardDraft = {
    ...draft,
    termOverrides: {
      ...draft.termOverrides,
      [id]: { section, included: true, title, body, ...(bold ? { bold } : {}) },
    },
  };
  const gone = replaces && termIds(draft).find((other) => isSlug(other, replaces));
  return gone ? removeTerm(next, gone) : next;
}

/** Takes back one change to the clauses and keeps everything done since. */
export function revertTerms(
  draft: WizardDraft,
  before: Pick<WizardDraft, 'termOverrides'>,
  after: Pick<WizardDraft, 'termOverrides'>,
): WizardDraft {
  const termOverrides = { ...draft.termOverrides };
  for (const id of Object.keys({ ...before.termOverrides, ...after.termOverrides })) {
    const was = before.termOverrides[id];
    if (was === after.termOverrides[id]) continue;
    if (was) termOverrides[id] = was;
    else delete termOverrides[id];
  }
  return { ...draft, termOverrides };
}

/** An id no clause of this lease has yet. */
export function freshTermId(draft: WizardDraft, slug = 'added'): string {
  const taken = new Set(termIds(draft));
  let id = slug;
  for (let n = 2; taken.has(id); n++) id = `${slug}-${n}`;
  return id;
}

export type TermSuggestion = ClauseSuggestion & {
  /** Taken out of this lease earlier; picking it puts it back as it was. */
  removed?: boolean;
};

/** Clauses this lease could still have: ones taken out of it, then ready-made ones that apply to it. */
export function termSuggestions(
  draft: WizardDraft,
  { terms, context }: Pick<Agreement, 'terms' | 'context'>,
  section: TemplateSection,
): TermSuggestion[] {
  const removed = terms
    .filter(
      (term) =>
        term.section === section &&
        !term.included &&
        conditionReason(term.includeWhen, context) !== null,
    )
    .map((term) => ({ ...term, group: 'Removed', removed: true }));
  const ready = clauseSuggestions({ items: terms, state: stateCode(draft.propertyState) }, section);
  return [
    ...removed,
    ...ready.filter((item) => conditionReason(item.includeWhen, context) !== null),
  ];
}

/** The clause that states a charge, put back when it was removed and added when it was never there. */
export function withChargeClause(
  draft: WizardDraft,
  { terms }: Pick<Agreement, 'terms'>,
  field: string,
): { draft: WizardDraft; id: string } | null {
  const gone = terms.find((term) => !term.included && term.source.includes(`{{${field}}}`));
  if (gone) return { draft: restoreTerm(draft, gone.id), id: gone.id };
  const ready = clauseWithField(field);
  if (!ready) return null;
  const id = freshTermId(draft, ready.id);
  return { draft: addTerm(draft, { ...ready, id }), id };
}

/** Swaps an amount typed into the wording for the lease's own value. Null when it is not a plain swap. */
export function withFieldInTerm(
  draft: WizardDraft,
  { terms }: Pick<Agreement, 'terms'>,
  id: string,
  subject: string,
): WizardDraft | null {
  const term = terms.find((entry) => entry.id === id);
  const body = term && withLeaseField(term.title, term.source, subject);
  return body ? updateTerm(draft, id, { body }) : null;
}

export const setConflictAside = (draft: WizardDraft, { id }: Pick<Conflict, 'id'>): WizardDraft =>
  draft.ignored.includes(id) ? draft : { ...draft, ignored: [...draft.ignored, id] };

/** Changes a value wherever the lease keeps it. */
export function setTermValue(draft: WizardDraft, key: string, value: string): WizardDraft {
  const patch = withLeaseValue(draft, key, value);
  return patch ? settle({ ...draft, ...patch }) : draft;
}

const FEES = [
  ['rentDueDay'],
  ['lateFee', 'lateFeeEnabled'],
  ['graceDays'],
  ['moveInFee', 'moveInFeeEnabled'],
  ['petDeposit'],
  ['returnedPaymentFee'],
  ['keyFee'],
] as const satisfies readonly (readonly (keyof WizardDraft)[])[];

/**
 * Writes the lease with another template. Clauses added to this lease come along unless the new
 * wording already has them, and so do fees somebody changed; the rest starts as the template says.
 */
export function chooseTemplate(draft: WizardDraft, template: TemplateDefinition): WizardDraft {
  const { template: current, propertyState, monthlyRent } = draft;
  const starting = startingFees(template, propertyState, monthlyRent);
  const before = current ? startingFees(current, propertyState, monthlyRent) : {};
  const fees = FEES.filter((keys) => !current || keys.every((key) => draft[key] === before[key]));
  const titles = new Set(template.items.map((item) => item.title.trim().toLowerCase()));
  const carried = Object.entries(draft.termOverrides).filter(([, override]) =>
    override.section ? !titles.has((override.title ?? '').trim().toLowerCase()) : false,
  );
  const next: WizardDraft = {
    ...draft,
    ...Object.fromEntries(fees.flat().map((key) => [key, starting[key]])),
    template,
    // A newer version of the same template still has the clauses that were edited here.
    termOverrides:
      current?.id === template.id ? draft.termOverrides : Object.fromEntries(carried),
  };
  const pets = draft.options.includes('pets-allowed');
  const allowed = Boolean(template.defaultFees.petsAllowed);
  const chosen = current && pets !== Boolean(current.defaultFees.petsAllowed);
  return settle(chosen || pets === allowed ? next : { ...next, ...withPets(next, allowed) });
}
