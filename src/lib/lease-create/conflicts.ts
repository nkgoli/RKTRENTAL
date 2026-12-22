import { SUBJECTS, type Said, type Subject } from './conflict-subjects';
import { fillWording, isLeaseField } from './fields';
import { listText } from './format';
import {
  CONDITION_LABELS,
  canMeet,
  type IncludeWhen,
  type ResolvedTerm,
  type TemplateContent,
  type TemplateFees,
  type TemplateItem,
  type TermsContext,
} from './templates';

/** One version of something. `itemId` is null when it is what the lease itself is set to. */
export type ConflictSide = {
  /** Null for what the lease is set to, which is also what the app charges. */
  itemId: string | null;
  title: string;
  says: string;
};
export type Conflict = {
  /** Stays the same until either side changes, so a manager can set one aside. */
  id: string;
  /** What the lease says two things about. */
  subject: string;
  sides: ConflictSide[];
  /** The lease field that holds the real value, and the clauses that say something else. */
  field?: string;
  typed?: string[];
  /** The lease charges this, but no clause says so. */
  missing?: boolean;
};
export type ConflictItem = Pick<TemplateItem, 'id' | 'section' | 'title' | 'body' | 'includeWhen'>;
/** What the lease is set to. `charged` means a clause has to state it. */
export type LeaseSetting = { subject: string; says: string; charged: boolean };

/** The end of "p.m." inside a sentence is followed by a small letter, so it does not split. */
const sentences = (text: string): string[] =>
  text.split(/(?<=[.!?][”"]?)\s+(?=[A-Z“"{])|\n+/).map((part) => part.trim()).filter(Boolean);

const known = new Map<string, Map<string, Said>>();
/** Everything a clause says, by subject. */
export function statementsOf(title: string, body: string): Map<string, Said> {
  const text = `${title}\n${body}`;
  const cached = known.get(text);
  if (cached) return cached;
  const all = new Map<string, Said>();
  const parts = sentences(body);
  parts.forEach((sentence, index) => {
    const nearby = `${title}. ${parts[index - 1] ?? ''} ${sentence}`;
    for (const { name, about, not, near, read } of SUBJECTS) {
      if (!about.every((pattern) => pattern.test(sentence)) || not?.test(sentence)) continue;
      if (near && !near.test(nearby)) continue;
      const says = read(sentence);
      if (says.size) all.set(name, new Map([...(all.get(name) ?? []), ...says]));
    }
  });
  if (known.size > 2000) known.clear();
  known.set(text, all);
  return all;
}

type Entry = ConflictSide & { said: Said; includeWhen: IncludeWhen };

function agree(subject: Subject | undefined, a: Said, b: Said): boolean {
  if ([...a.keys()].some((key) => b.has(key))) return true;
  // "Not allowed" and "only with consent" can stand together; "allowed" cannot stand with either.
  return Boolean(subject?.permission) && !a.has('yes') && !b.has('yes');
}

const plain = (title: string) => title.trim().toLowerCase().replace(/\W+$/, '');

/**
 * Terms that cannot both be true. Every clause is read for the amounts, deadlines, permissions and
 * duties it states. Two clauses that can be in the same lease and say different things about the
 * same subject conflict, and so does a clause that disagrees with what the lease is set to.
 */
export function findConflicts(
  items: ConflictItem[],
  {
    values,
    settings = [],
    ignored = [],
    together = false,
  }: {
    /** What fields stand for. Fields without a value are compared as fields. */
    values?: Record<string, string>;
    settings?: LeaseSetting[];
    /** Conflicts a manager has looked at and set aside. */
    ignored?: readonly string[];
    /** These items are one lease, whatever their conditions say. */
    together?: boolean;
  } = {},
): Conflict[] {
  const subjects = new Map<string, Entry[]>();
  const add = (subject: string, entry: Entry) =>
    subjects.set(subject, [...(subjects.get(subject) ?? []), entry]);
  for (const item of items) {
    const body = values ? fillWording(item.body, (key) => values[key]) : item.body;
    for (const [subject, said] of statementsOf(item.title, body))
      add(subject, {
        itemId: item.id,
        title: item.title.trim(),
        says: listText([...new Set(said.values())]),
        said,
        includeWhen: item.includeWhen,
      });
  }

  const conflicts: Conflict[] = [];
  const found = (subject: string, entries: Entry[], missing = false) => {
    const field = SUBJECTS.find((entry) => entry.name === subject)?.field;
    const set = entries.find((entry) => entry.itemId === null);
    const typed = set ? entries.filter((entry) => entry !== set && !agree(undefined, entry.said, set.said)) : [];
    // A clause that already has the lease's own value speaks for it.
    const sides = entries.length > typed.length + 1 ? entries.filter((entry) => entry !== set) : entries;
    conflicts.push({
      id: [subject, ...sides.map((side) => `${side.itemId ?? ''}=${[...side.said.keys()].sort().join(',')}`)].join('|'),
      subject,
      sides: sides.map(({ itemId, title, says }) => ({ itemId, title, says })),
      ...(field ? { field, typed: typed.flatMap(({ itemId }) => itemId ?? []) } : {}),
      ...(missing ? { missing } : {}),
    });
  };

  for (const { subject, says, charged } of settings) {
    const definition = SUBJECTS.find((entry) => entry.name === subject);
    const field = definition?.field;
    const said = definition?.read(definition.phrase?.(says) ?? says) ?? new Map();
    const entry: Entry = {
      itemId: null,
      title: 'Lease',
      says,
      said: said.size ? said : new Map([[says, says]]),
      includeWhen: 'ALWAYS',
    };
    if (subjects.has(subject)) add(subject, entry);
    else if (charged && !items.some((item) => item.body.includes(`{{${field}}}`)))
      found(subject, [entry], true);
  }

  for (const [name, entries] of subjects) {
    const subject = SUBJECTS.find((entry) => entry.name === name);
    const sides = entries.filter((entry) =>
      entries.some(
        (other) =>
          other !== entry &&
          (together || canMeet(entry.includeWhen, other.includeWhen)) &&
          !agree(subject, entry.said, other.said),
      ),
    );
    if (sides.length) found(name, sides);
  }

  const entry = (item: ConflictItem, says: string): Entry => ({
    itemId: item.id,
    title: item.title.trim(),
    says,
    said: new Map([[says, says]]),
    includeWhen: item.includeWhen,
  });
  items.forEach((item, index) => {
    for (const other of items.slice(index + 1)) {
      if (!canMeet(item.includeWhen, other.includeWhen)) {
        if (together)
          found(CONDITION_LABELS[item.includeWhen], [
            entry(item, CONDITION_LABELS[item.includeWhen]),
            entry(other, CONDITION_LABELS[other.includeWhen]),
          ]);
      } else if (item.section === other.section && plain(item.title) && plain(item.title) === plain(other.title))
        found('Same title', [entry(item, item.title), entry(other, other.title)]);
    }
  });
  return conflicts.filter(({ id }) => !ignored.includes(id));
}

const FEES: Record<string, keyof TemplateFees> = {
  late_fee: 'lateFee',
  move_in_fee: 'moveInFee',
  pet_deposit: 'petDeposit',
  returned_payment_fee: 'returnedPaymentFee',
  key_fee: 'keyFee',
};
const amount = (text: string | undefined) => Number((text ?? '').replace(/[^\d.]/g, '')) > 0;
const leaseSubjects = SUBJECTS.filter(({ field }) => field && isLeaseField(field));

/** Conflicts in a template: every pair of clauses that could end up in the same lease. */
export const templateConflicts = (content: TemplateContent): Conflict[] =>
  findConflicts(content.items, {
    values: content.values,
    ignored: content.ignored,
    // Each lease has its own amounts and dates, so one typed into a template is wrong for most.
    settings: leaseSubjects.map(({ name, field }) => ({
      subject: name,
      says: `{{${field}}}`,
      charged: field === 'monthly_rent' || Boolean(FEES[field!] && amount(String(content.defaultFees[FEES[field!]] ?? ''))),
    })),
  });

/** Conflicts in one lease, including with what the app will charge for it. */
export function leaseConflicts(
  terms: ResolvedTerm[],
  context: TermsContext,
  { values, ignored }: { values?: Record<string, string>; ignored?: readonly string[] } = {},
): Conflict[] {
  const own = context.values ?? {};
  const charges: Record<string, boolean | undefined> = {
    monthly_rent: true,
    security_deposit: context.securityDeposit,
    move_in_fee: context.moveInFee,
    pet_deposit: context.petFee && amount(own.pet_deposit),
    late_fee: context.lateFee,
    returned_payment_fee: context.returnedFee,
    key_fee: context.keyFee,
  };
  return findConflicts(
    terms.filter((term) => term.included).map((term) => ({ ...term, body: term.source })),
    {
      values: { ...values, ...own },
      ignored,
      together: true,
      settings: leaseSubjects.flatMap(({ name, field }) => {
        const says = own[field!]?.trim();
        return says ? [{ subject: name, says, charged: Boolean(charges[field!]) }] : [];
      }),
    },
  );
}

/** The wording with a typed amount swapped for the lease's own field, or null when it is not that simple. */
export function withLeaseField(title: string, body: string, subject: string): string | null {
  const field = SUBJECTS.find((entry) => entry.name === subject)?.field;
  const said = statementsOf(title, body).get(subject);
  if (!field || !said) return null;
  let next = body;
  for (const text of said.values()) {
    if (text.startsWith('{{')) continue;
    // "5 days" keeps its unit; the field is only the number.
    const days = /^(\S+)( days?)$/i.exec(text);
    if (/\b(?:day|week|month|year|hour)s?$/i.test(text) && !days) return null;
    next = next.replace(text, days ? `{{${field}}} days` : `{{${field}}}`);
  }
  return next === body ? null : next;
}
