import { CLAUSE_LIBRARY, GENERIC_ITEMS } from './generic-lease';
import {
  fieldKey,
  isLeaseField,
  knownField,
  modernPartyNames,
  splitWording,
  usesOldPartyNames,
} from './fields';
import { optionalDisclosures, stateDisclosures, type ReadyClause } from './state-leases';
import { SECTIONS, type TemplateContent, type TemplateItem, type TemplateSection } from './templates';
import { STATE_NAMES, stateCode } from './us-states';

/** Every change the template editor can make. Each returns new content, or the same one unchanged. */

const withItems = (content: TemplateContent, items: TemplateItem[]): TemplateContent => ({
  ...content,
  items: items.map((item, order) => (item.order === order ? item : { ...item, order })),
});

export function updateItem(
  content: TemplateContent,
  id: string,
  patch: Partial<Omit<TemplateItem, 'id' | 'order' | 'section'>>,
): TemplateContent {
  const current = content.items.find((item) => item.id === id);
  if (!current) return content;
  const next = { ...current, ...patch };
  const same = (Object.keys(patch) as (keyof typeof patch)[]).every((key) => current[key] === next[key]);
  return same ? content : withItems(content, content.items.map((item) => (item.id === id ? next : item)));
}

export type NewItem = Omit<TemplateItem, 'order'>;

/** Adds after `afterId`, first in the section for null, or last in it when nothing is given. */
export function insertItem(
  content: TemplateContent,
  item: NewItem,
  afterId?: string | null,
): TemplateContent {
  const items = [...content.items];
  let at = items.findIndex((entry) => entry.id === afterId) + 1;
  if (!at) {
    // Sections keep their order even while one of them is empty.
    const rank = SECTIONS.indexOf(item.section);
    const from = items.findIndex((entry) => SECTIONS.indexOf(entry.section) >= rank);
    const to = items.findIndex((entry) => SECTIONS.indexOf(entry.section) > rank);
    const edge = afterId === null ? from : to;
    at = edge < 0 ? items.length : edge;
  }
  const { id, section, title, body, includeWhen, required, bold } = item;
  items.splice(at, 0, {
    id, section, title, body, includeWhen, required, order: at, ...(bold ? { bold } : {}),
  });
  return withItems(content, items);
}

/** A clause that came with a template, whichever template's id it carries now. */
export const isSlug = (id: string, slug: string): boolean => id.split('.').pop() === slug;

const READY: NewItem[] = [...GENERIC_ITEMS, ...CLAUSE_LIBRARY];
const titled = ({ title }: Pick<TemplateItem, 'title'>) => title.trim().toLowerCase();

/** A ready-made clause in some wording, whatever its id or its title have become. */
export function readyIn<Item extends Pick<TemplateItem, 'id' | 'title'>>(
  items: Item[],
  slug: string,
): Item | undefined {
  const usual = READY.find((item) => isSlug(item.id, slug));
  return (
    items.find((item) => isSlug(item.id, slug)) ??
    (usual && items.find((item) => titled(item) === titled(usual)))
  );
}

/** Adds a clause of the general lease after the one it follows there. */
export function addUsual(content: TemplateContent, slug: string, id: string): TemplateContent {
  const at = GENERIC_ITEMS.findIndex((item) => isSlug(item.id, slug));
  if (at < 0) return content;
  const ready = GENERIC_ITEMS[at];
  const before = GENERIC_ITEMS.slice(0, at)
    .filter((item) => item.section === ready.section)
    .flatMap((item) => readyIn(content.items, item.id) ?? []);
  return insertItem(content, { ...ready, id }, before.at(-1)?.id ?? null);
}

/** Adds a ready-made clause, in the place of the one it cannot stand beside when there is one. */
export function addReady(
  content: TemplateContent,
  { replaces, ...ready }: ReadyClause,
  afterId?: string | null,
): TemplateContent {
  const gone = replaces && content.items.find((item) => isSlug(item.id, replaces));
  return gone
    ? removeItem(insertItem(content, ready, gone.id), gone.id)
    : insertItem(content, ready, afterId);
}

export const removeItem = (content: TemplateContent, id: string): TemplateContent =>
  content.items.some((item) => item.id === id)
    ? withItems(content, content.items.filter((item) => item.id !== id))
    : content;

/** Moves a clause to a position within its own section. */
export function placeItem(content: TemplateContent, id: string, index: number): TemplateContent {
  const moving = content.items.find((item) => item.id === id);
  if (!moving) return content;
  const siblings = content.items.filter((item) => item.section === moving.section);
  const to = Math.max(0, Math.min(index, siblings.length - 1));
  if (siblings.indexOf(moving) === to) return content;
  const rest = siblings.filter((item) => item !== moving);
  rest.splice(to, 0, moving);
  let next = 0;
  return withItems(
    content,
    content.items.map((item) => (item.section === moving.section ? rest[next++] : item)),
  );
}

export function moveItem(content: TemplateContent, id: string, by: number): TemplateContent {
  const moving = content.items.find((item) => item.id === id);
  if (!moving) return content;
  const siblings = content.items.filter((item) => item.section === moving.section);
  return placeItem(content, id, siblings.indexOf(moving) + by);
}

export function duplicateItem(content: TemplateContent, id: string, newId: string): TemplateContent {
  const source = content.items.find((item) => item.id === id);
  return source
    ? insertItem(content, { ...source, id: newId, title: `${source.title} copy`, required: false }, id)
    : content;
}

export const setValue = (content: TemplateContent, key: string, value: string): TemplateContent =>
  (content.values[key] ?? '') === value
    ? content
    : { ...content, values: { ...content.values, [key]: value } };

/**
 * Which run of edits a change to some wording belongs to, for undo. Null is a step of its own:
 * a field, a new line, or anything pasted.
 */
export function editRun(before: string, after: string): 'type' | 'erase' | null {
  const grew = after.length - before.length;
  if (fieldsCount(before) !== fieldsCount(after)) return null;
  if (after.split('\n').length !== before.split('\n').length) return null;
  if (Math.abs(grew) > 1) return null;
  return grew < 0 ? 'erase' : 'type';
}
const fieldsCount = (body: string) => splitWording(body).filter((part) => 'key' in part).length;

type Compared = Pick<TemplateItem, 'id' | 'title' | 'body' | 'includeWhen' | 'bold'>;

/** The clause that differs between two versions of the lease, for scrolling to an undone change. */
export function changedItem(
  before: { items: Compared[] },
  after: { items: Compared[] },
): string | null {
  const old = new Map(before.items.map((item) => [item.id, item]));
  const differs = (item: Compared) => {
    const was = old.get(item.id);
    return (
      !was ||
      was.title !== item.title ||
      was.body !== item.body ||
      was.includeWhen !== item.includeWhen ||
      Boolean(was.bold) !== Boolean(item.bold)
    );
  };
  const edited = after.items.find(differs);
  if (edited) return edited.id;
  const index = before.items.findIndex((item, at) => after.items[at]?.id !== item.id);
  return index < 0 ? null : (after.items[Math.min(index, after.items.length - 1)]?.id ?? null);
}

/** The ready-made clause that states a field, such as the late fee. */
export const clauseWithField = (field: string): NewItem | undefined =>
  READY.find((item) => item.body.includes(`{{${field}}}`));

export const setAside = (content: TemplateContent, id: string): TemplateContent => ({
  ...content,
  ignored: [...content.ignored.filter((entry) => entry !== id), id],
});

/** Finds the field someone typed a name for, or makes one of their own. */
export function fieldFor(
  content: TemplateContent,
  name: string,
): { content: TemplateContent; key: string } | null {
  const label = name.trim().replace(/\s+/g, ' ').slice(0, 60);
  const base = fieldKey(label);
  if (!base) return null;
  const labelled = Object.entries(content.labels).find(
    ([, text]) => text.toLowerCase() === label.toLowerCase(),
  );
  if (labelled) return { content, key: labelled[0] };
  let key = base;
  // A name of their own must not take over a field the lease fills in.
  for (let n = 2; knownField(key) || (content.labels[key] ?? label) !== label; n++) key = `${base}_${n}`;
  return { key, content: { ...content, labels: { ...content.labels, [key]: label } } };
}

export const hasOldPartyNames = (content: TemplateContent): boolean =>
  content.items.some(
    (item) =>
      !/lead/i.test(item.title) && (usesOldPartyNames(item.body) || usesOldPartyNames(item.title)),
  );

/**
 * Lessor becomes Landlord and Lessee becomes Tenant. The federal lead warning is left alone: its
 * wording is set by regulation.
 */
export const withModernPartyNames = (content: TemplateContent): TemplateContent =>
  withItems(
    content,
    content.items.map((item) =>
      /lead/i.test(item.title)
        ? item
        : { ...item, title: modernPartyNames(item.title), body: modernPartyNames(item.body) },
    ),
  );

export type ClauseSuggestion = ReadyClause & { group: string };

/** Ready-made clauses that are not in this wording yet. */
export function clauseSuggestions(
  content: { state: string | null; items: Pick<TemplateItem, 'title'>[] },
  section: TemplateSection,
): ClauseSuggestion[] {
  const present = new Set(content.items.map((item) => item.title.trim().toLowerCase()));
  const state = stateCode(content.state);
  const library = [
    ...(state
      ? [...stateDisclosures(state), ...optionalDisclosures(state)].map((item) => ({
          ...item,
          group: STATE_NAMES[state],
        }))
      : []),
    ...CLAUSE_LIBRARY.map((item) => ({ ...item, group: 'More clauses' })),
    ...GENERIC_ITEMS.map((item) => ({ ...item, group: 'Standard clauses' })),
  ];
  const seen = new Set<string>();
  return library.filter((item) => {
    const title = item.title.toLowerCase();
    if (item.section !== section || present.has(title) || seen.has(title)) return false;
    seen.add(title);
    return true;
  });
}

/** Fields the wording uses that this template, not each lease, gives a value to. */
export const sharedFields = (keys: string[]): string[] => keys.filter((key) => !isLeaseField(key));
