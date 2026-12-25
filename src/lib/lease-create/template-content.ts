import { parseMoney } from '@/lib/leases/core';
import { newId } from '@/lib/new-id';
import { fieldsIn, isLeaseField } from './fields';
import { amountText, ordinal } from './format';
import {
  INCLUDE_WHEN,
  SECTIONS,
  type IncludeWhen,
  type TemplateContent,
  type TemplateDefinition,
  type TemplateFees,
  type TemplateItem,
  type TemplateSection,
  type TermOverride,
} from './templates';
import { stateCode } from './us-states';

export const LIMITS = { items: 100, name: 120, title: 160, body: 4000, value: 300, label: 60 } as const;

/** A template's usual amounts, each with the field that states it in the wording. */
export const FEE_FIELDS = [
  ['lateFee', 'Late fee', 'late_fee'],
  ['returnedPaymentFee', 'Returned payment', 'returned_payment_fee'],
  ['moveInFee', 'Move-in fee', 'move_in_fee'],
  ['petDeposit', 'Pet deposit', 'pet_deposit'],
  ['keyFee', 'Key replacement', 'key_fee'],
] as const satisfies [keyof TemplateFees, string, string][];

/** Whether an amount is more than nothing. */
export const isCharged = (amount = ''): boolean => Number(parseMoney(amount) ?? 0) > 0;

/** What the usual terms say in the wording. The lease's other fields are each lease's own. */
export const usualValues = (fees: TemplateFees): Record<string, string> => ({
  rent_due_day: ordinal(fees.rentDueDay ?? 1),
  ...(fees.graceDays >= 0 ? { grace_period_days: String(fees.graceDays) } : {}),
  ...Object.fromEntries(
    FEE_FIELDS.filter(([fee]) => isCharged(fees[fee])).map(([fee, , field]) => [field, amountText(fees[fee])]),
  ),
});

const record = (raw: unknown): Record<string, unknown> =>
  raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
const text = (raw: unknown, max: number): string =>
  (typeof raw === 'string' || typeof raw === 'number' ? String(raw) : '').slice(0, max);
const textMap = (raw: unknown, max: number): Record<string, string> =>
  Object.fromEntries(
    Object.entries(record(raw))
      .filter(([key, value]) => /^[a-z][a-z0-9_]{0,47}$/.test(key) && typeof value === 'string')
      .slice(0, 200)
      .map(([key, value]) => [key, (value as string).slice(0, max)]),
  );

export function cleanFees(raw: unknown): TemplateFees {
  const fees = record(raw);
  const grace = Number(fees.graceDays ?? 5);
  const due = Number(fees.rentDueDay);
  return {
    lateFee: text(fees.lateFee ?? '75', 20).trim(),
    graceDays: Number.isFinite(grace) ? grace : -1,
    moveInFee: text(fees.moveInFee, 20).trim(),
    petDeposit: text(fees.petDeposit, 20).trim(),
    returnedPaymentFee: text(fees.returnedPaymentFee, 20).trim(),
    keyFee: text(fees.keyFee, 20).trim(),
    // Only what differs: most templates have neither.
    ...(Number.isInteger(due) && due > 1 && due <= 28 ? { rentDueDay: due } : {}),
    ...(fees.petsAllowed === true ? { petsAllowed: true } : {}),
  };
}

/** Clause ids are primary keys, so a new one always carries its template's id. */
export const newItemId = (templateId: string, slug: string = newId().slice(0, 8)): string =>
  `${templateId}.${slug}`;

/**
 * Rebuilds content from untrusted JSON. Unfinished work is kept as it is, including a clause with
 * no title or wording that is too long; `contentProblems` reports those before publishing.
 */
export function cleanContent(raw: unknown): TemplateContent {
  const content = record(raw);
  const entries = Array.isArray(content.items) ? content.items.slice(0, LIMITS.items * 2) : [];
  const seen = new Set<string>();
  const items = entries.map((entry, index): TemplateItem => {
    const item = record(entry);
    let id = text(item.id, 120) || `item-${index}`;
    while (seen.has(id)) id = `${id}-${index}`;
    seen.add(id);
    return {
      id,
      section: SECTIONS.includes(item.section as TemplateSection)
        ? (item.section as TemplateSection)
        : 'CLAUSE',
      title: text(item.title, LIMITS.title * 2),
      body: text(item.body, LIMITS.body * 5),
      order: index,
      required: item.required === true,
      includeWhen: INCLUDE_WHEN.includes(item.includeWhen as IncludeWhen)
        ? (item.includeWhen as IncludeWhen)
        : 'ALWAYS',
      ...(item.bold === true ? { bold: true } : {}),
    };
  });
  return {
    name: text(content.name, LIMITS.name * 2),
    state: stateCode(text(content.state, 40)),
    // Always terms, then rules, then disclosures, which is how the lease reads.
    items: SECTIONS.flatMap((section) => items.filter((item) => item.section === section)).map(
      (item, order) => ({ ...item, order }),
    ),
    defaultFees: cleanFees(content.defaultFees),
    values: textMap(content.values, LIMITS.value),
    labels: textMap(content.labels, LIMITS.label),
    ignored: (Array.isArray(content.ignored) ? content.ignored : [])
      .filter((entry): entry is string => typeof entry === 'string' && entry.length <= 1000)
      .slice(0, 200),
  };
}

export const contentOf = (definition: TemplateDefinition | TemplateContent): TemplateContent =>
  cleanContent({ ...definition });

/**
 * A lease's wording as a new template. Fields stay fields, so nothing about the tenant or the home
 * comes along; what was removed from the lease stays out, and what was added by hand is always in.
 */
export function contentFromLease(
  template: TemplateDefinition,
  overrides: Record<string, TermOverride>,
  typed: Record<string, string>,
  name: string,
): TemplateContent {
  const base = contentOf(template);
  const items = [...base.items];
  for (const [id, { section, title = '', body = '', bold }] of Object.entries(overrides))
    if (section && !items.some((item) => item.id === id))
      items.push({
        id, section, title, body, bold, order: items.length, required: false, includeWhen: 'ALWAYS',
      });
  return cleanContent({
    ...base,
    name,
    items: items
      .filter((item) => overrides[item.id]?.included !== false)
      .map((item) => {
        const { included, title, body, bold } = overrides[item.id] ?? {};
        return {
          ...item,
          title: title ?? item.title,
          body: body ?? item.body,
          bold: bold ?? item.bold,
          includeWhen: included ? 'ALWAYS' : item.includeWhen,
        };
      }),
    values: {
      ...base.values,
      ...Object.fromEntries(
        Object.entries(typed).filter(([key, value]) => value.trim() && !isLeaseField(key)),
      ),
    },
  });
}

/** Trimmed, renumbered and without empty values: what publishing stores. */
export function finishContent(content: TemplateContent): TemplateContent {
  const filled = (map: Record<string, string>) =>
    Object.fromEntries(
      Object.entries(map)
        .map(([key, value]) => [key, value.trim()])
        .filter(([, value]) => value)
        .sort(([a], [b]) => (a < b ? -1 : 1)),
    );
  return {
    name: content.name.trim(),
    state: content.state,
    items: content.items.map((item, order) => ({
      id: item.id,
      section: item.section,
      title: item.title.trim(),
      body: item.body.trim(),
      order,
      required: item.required,
      includeWhen: item.includeWhen,
      ...(item.bold ? { bold: true } : {}),
    })),
    defaultFees: cleanFees(content.defaultFees),
    values: filled(content.values),
    labels: filled(content.labels),
    ignored: [...new Set(content.ignored)].sort(),
  };
}

export const sameContent = (a: TemplateContent, b: TemplateContent): boolean =>
  JSON.stringify(finishContent(a)) === JSON.stringify(finishContent(b));

/** Every field the wording uses, in reading order. */
export const contentFields = (content: Pick<TemplateContent, 'items'>): string[] => [
  ...new Set(content.items.flatMap((item) => fieldsIn(item.body))),
];

export type ContentProblem = {
  part: 'name' | 'clauses' | 'title' | 'body' | keyof TemplateFees;
  itemId?: string;
  message: string;
};

/** What has to be fixed before this can be published. */
export function contentProblems(raw: TemplateContent): ContentProblem[] {
  const content = finishContent(raw);
  const problems: ContentProblem[] = [];
  if (!content.name) problems.push({ part: 'name', message: 'Name this template.' });
  else if (content.name.length > LIMITS.name)
    problems.push({ part: 'name', message: `Keep the name to ${LIMITS.name} characters.` });
  if (!content.items.some((item) => item.section === 'CLAUSE'))
    problems.push({ part: 'clauses', message: 'Add at least one clause.' });
  if (content.items.length > LIMITS.items)
    problems.push({ part: 'clauses', message: `Keep the lease to ${LIMITS.items} clauses.` });
  for (const { id: itemId, title, body } of content.items) {
    if (!title) problems.push({ part: 'title', itemId, message: 'Add a title.' });
    else if (title.length > LIMITS.title)
      problems.push({ part: 'title', itemId, message: `Keep the title to ${LIMITS.title} characters.` });
    if (!body) problems.push({ part: 'body', itemId, message: 'Add the wording.' });
    else if (body.length > LIMITS.body)
      problems.push({
        part: 'body',
        itemId,
        message: `Keep a clause to ${LIMITS.body.toLocaleString('en-US')} characters.`,
      });
  }
  for (const [part] of FEE_FIELDS)
    if (content.defaultFees[part] && parseMoney(content.defaultFees[part]) === null)
      problems.push({ part, message: 'Enter a valid amount.' });
  const { graceDays } = content.defaultFees;
  if (!Number.isInteger(graceDays) || graceDays < 0 || graceDays > 31)
    problems.push({ part: 'graceDays', message: 'Enter 0 to 31 days.' });
  return problems;
}
