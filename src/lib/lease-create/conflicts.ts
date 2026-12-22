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

/** What a clause says about one subject, and what each of its sentences says. */
type Stated = { said: Said; parts: { sentence: string; said: Said }[] };
const known = new Map<string, Map<string, Stated>>();
/** Everything a clause says, by subject. */
export function statementsOf(title: string, body: string): Map<string, Stated> {
  const text = `${title}\n${body}`;
  const cached = known.get(text);
  if (cached) return cached;
  const all = new Map<string, Stated>();
  const parts = sentences(body);
  parts.forEach((sentence, index) => {
    const nearby = `${title}. ${parts[index - 1] ?? ''} ${sentence}`;
    for (const { name, about, not, near, read } of SUBJECTS) {
      if (!about.every((pattern) => pattern.test(sentence)) || not?.test(sentence)) continue;
      if (near && !near.test(nearby)) continue;
      const said = read(sentence);
      if (!said.size) continue;
      const before = all.get(name);
      all.set(name, {
        said: new Map([...(before?.said ?? []), ...said]),
        parts: [...(before?.parts ?? []), { sentence, said }],
      });
    }
  });
  if (known.size > 2000) known.clear();
  known.set(text, all);
  return all;
}

type Entry = ConflictSide & {
  said: Said;
  includeWhen: IncludeWhen;
  /** One of its sentences disagrees with what the lease is set to. */
  off?: boolean;
  /** Two of its sentences disagree with each other. */
  torn?: boolean;
};

const shares = (a: Said, b: Said) => [...a.keys()].some((key) => b.has(key));
function agree(subject: Subject | undefined, a: Said, b: Said): boolean {
  if (shares(a, b)) return true;
  // "Not allowed" and "only with consent" can stand together; "allowed" cannot stand with either.
  return Boolean(subject?.permission) && !a.has('yes') && !b.has('yes');
}

/** A sentence about a special case can differ from the rule beside it. */
const SPECIAL =
  /\b(?:if|when|unless|except|until|once|otherwise|instead|other|another|also|more|longer|shorter|earlier|later|sooner|weekends?|weekdays?|holidays?|emergenc\w+)\b/i;
/** One clause that says two things: "up to 14 days. Guests may stay 7 days." */
function isTorn(subject: Subject | undefined, { parts }: Stated): boolean {
  if (subject?.permission || parts.length < 2) return false;
  const rules = parts.filter(({ sentence }) => !SPECIAL.test(sentence));
  return rules.some((a, index) => rules.slice(index + 1).some((b) => !shares(a.said, b.said)));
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
    for (const [name, stated] of statementsOf(item.title, body))
      add(name, {
        itemId: item.id,
        title: item.title.trim(),
        says: listText([...new Set(stated.said.values())]),
        said: stated.said,
        includeWhen: item.includeWhen,
        torn: isTorn(
          SUBJECTS.find((entry) => entry.name === name),
          stated,
        ),
      });
  }

  const conflicts: Conflict[] = [];
  const found = (subject: string, entries: Entry[], missing = false) => {
    const field = SUBJECTS.find((entry) => entry.name === subject)?.field;
    const set = entries.find((entry) => entry.itemId === null);
    const typed = set
      ? entries.filter((entry) => entry !== set && (entry.off || !agree(undefined, entry.said, set.said)))
      : [];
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
    const stating = subjects.get(subject);
    if (stating) {
      // Read without the values, so the rent named in a late fee clause is not taken for the fee.
      const own = field ? `{{${field}}}` : says;
      const right: Said = new Map([...entry.said, ...(definition?.read(definition.phrase?.(own) ?? own) ?? [])]);
      for (const side of stating) {
        const item = items.find(({ id }) => id === side.itemId);
        const stated = item && statementsOf(item.title, item.body).get(subject);
        side.off = stated?.parts.some(({ said: one }) => !shares(one, right));
      }
      add(subject, entry);
    } else if (charged && !items.some((item) => item.body.includes(`{{${field}}}`)))
      found(subject, [entry], true);
  }

  for (const [name, entries] of subjects) {
    const subject = SUBJECTS.find((entry) => entry.name === name);
    const clash = (a: Entry, b: Entry) =>
      !agree(subject, a.said, b.said) || Boolean(a.itemId === null ? b.off : b.itemId === null && a.off);
    const sides = entries.filter(
      (entry) =>
        entry.torn ||
        entries.some(
          (other) =>
            other !== entry &&
            (together || canMeet(entry.includeWhen, other.includeWhen)) &&
            clash(entry, other),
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
  const said = statementsOf(title, body).get(subject)?.said;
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
