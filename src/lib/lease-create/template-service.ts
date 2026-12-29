import { Prisma, type PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { GENERIC_ITEMS, genericContent } from './generic-lease';
import { stateLease } from './state-leases';
import {
  LIMITS,
  cleanContent,
  contentProblems,
  finishContent,
  newItemId,
  sameContent,
  type ContentProblem,
} from './template-content';
import type { TemplateContent, TemplateDefinition, TemplateItem } from './templates';
import { stateCode } from './us-states';
import { STANDARD_V2_ITEMS } from './standard-v2';

export const STANDARD_NAME = 'Standard residential lease';

const include = { items: { orderBy: { sortOrder: 'asc' as const } } };
/** New leases can start from it: it was published, and isn't put away. */
const offered = { version: { gt: 0 }, archivedAt: null };
type Row = Prisma.LeaseTemplateGetPayload<{ include: typeof include }>;
type Tx = Prisma.TransactionClient;

export class TemplateError extends Error {}
const notFound = () => new TemplateError('Template not found.');
const json = (value: unknown) => value as Prisma.InputJsonValue;

/** The published wording of a stored template. */
function rowContent(row: Row): TemplateContent {
  const { values, labels, ignored } = cleanContent(row.fieldValues);
  return {
    ...cleanContent({
      name: row.name,
      state: row.state,
      defaultFees: row.defaultFees,
      items: row.items.map((item) => ({ ...item, order: item.sortOrder })),
    }),
    values,
    labels,
    ignored,
  };
}

export const toDefinition = (row: Row): TemplateDefinition => ({
  ...rowContent(row),
  id: row.id,
  version: row.version,
});

const columns = (content: TemplateContent) => ({
  name: content.name,
  state: content.state,
  defaultFees: json(content.defaultFees),
  fieldValues: json({ values: content.values, labels: content.labels, ignored: content.ignored }),
});
const itemRows = (items: TemplateItem[]) =>
  items.map(({ order, bold = false, ...item }) => ({ ...item, bold, sortOrder: order }));

/** Ids are primary keys: keep the ones this template already owns and prefix anything else. */
function ownItems(content: TemplateContent, templateId: string, known: Set<string>): TemplateContent {
  const used = new Set<string>();
  const own = (id: string) => {
    const slug = id.split('.').pop()!.replace(/[^\w-]/g, '').slice(-48);
    const base =
      known.has(id) || id.startsWith(`${templateId}.`) ? id : newItemId(templateId, slug || 'clause');
    let next = base;
    for (let n = 2; used.has(next); n++) next = `${base}-${n}`;
    used.add(next);
    return next;
  };
  return { ...content, items: content.items.map((item) => ({ ...item, id: own(item.id) })) };
}

const keepVersion = (
  tx: Tx,
  row: { id: string; organizationId: string },
  version: number,
  content: TemplateContent,
  by: string | null,
  publishedAt = new Date(),
) =>
  tx.leaseTemplateVersion.upsert({
    where: { templateId_version: { templateId: row.id, version } },
    create: {
      organizationId: row.organizationId,
      templateId: row.id,
      version,
      name: content.name,
      content: json(content),
      publishedAt,
      publishedBy: by,
    },
    update: {},
  });

/** Replaces the published wording and keeps both the outgoing and the new version in history. */
async function writeVersion(tx: Tx, row: Row, content: TemplateContent, by: string | null) {
  const next = ownItems(finishContent(content), row.id, new Set(row.items.map((item) => item.id)));
  if (row.version > 0) await keepVersion(tx, row, row.version, rowContent(row), null, row.updatedAt);
  const version = row.version + 1;
  await tx.leaseTemplateItem.deleteMany({
    where: { templateId: row.id, organizationId: row.organizationId },
  });
  const saved = await tx.leaseTemplate.update({
    where: { id: row.id },
    data: {
      ...columns(next),
      version,
      draft: Prisma.DbNull,
      draftSavedAt: null,
      draftSavedBy: null,
      items: { create: itemRows(next.items) },
    },
    include,
  });
  await keepVersion(tx, row, version, next, by);
  return saved;
}

async function insertTemplate(
  tx: Tx,
  organizationId: string,
  content: TemplateContent,
  by: string | null,
): Promise<Row> {
  const { id } = await tx.leaseTemplate.create({
    data: { organizationId, ...columns(content), version: 1 },
    select: { id: true },
  });
  const own = ownItems(finishContent(content), id, new Set());
  const row = await tx.leaseTemplate.update({
    where: { id },
    data: { items: { create: itemRows(own.items) } },
    include,
  });
  await keepVersion(tx, row, 1, own, by);
  return row;
}

const sameWording = (items: Row['items'], stock: TemplateItem[]): boolean =>
  items.length === stock.length &&
  items.every((item, index) => {
    const { title, body, section, includeWhen, required, bold = false } = stock[index];
    return (
      item.title === title &&
      item.body === body &&
      item.section === section &&
      item.includeWhen === includeWhen &&
      item.required === required &&
      item.bold === bold
    );
  });

/**
 * The standard lease from an earlier release, untouched, so it can move to the current one. A version
 * that somebody published has their name on it. The first releases kept no versions.
 */
function isOutdated(row: Row & { versions: { publishedBy: string | null }[] }): boolean {
  if (row.name !== STANDARD_NAME || row.draft) return false;
  const [latest] = row.versions;
  if (latest) return latest.publishedBy === null && !sameWording(row.items, GENERIC_ITEMS);
  return row.version === 1 || (row.version === 2 && sameWording(row.items, STANDARD_V2_ITEMS));
}

/**
 * The lease an organization falls back to. The first one is created from the general lease;
 * wording from an earlier release that nobody edited moves to it as the next version, and the
 * version it replaces stays in history.
 */
export async function ensureStandardTemplate(
  organizationId: string,
  client: PrismaClient = db,
): Promise<TemplateDefinition> {
  const find = (tx: Tx | PrismaClient) =>
    tx.leaseTemplate.findMany({
      where: { organizationId, ...offered },
      include: {
        ...include,
        versions: { select: { publishedBy: true }, orderBy: { version: 'desc' }, take: 1 },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
  type Found = Awaited<ReturnType<typeof find>>[number];
  const pick = (rows: Found[]) => rows.find((row) => row.name === STANDARD_NAME) ?? rows[0];

  const first = pick(await find(client));
  if (first && !isOutdated(first)) return toDefinition(first);
  return client.$transaction(async (tx) => {
    // One request at a time per organization, so two first visits cannot create two leases.
    await tx.$queryRaw`SELECT "id" FROM "Organization" WHERE "id" = ${organizationId} FOR UPDATE`;
    const current = pick(await find(tx));
    if (current && !isOutdated(current)) return toDefinition(current);
    const { defaultFees, ...general } = genericContent(STANDARD_NAME);
    const row = current
      ? await writeVersion(tx, current, { ...general, defaultFees: rowContent(current).defaultFees }, null)
      : await insertTemplate(tx, organizationId, { ...general, defaultFees }, null);
    await tx.property.updateMany({
      where: { organizationId, defaultLeaseTemplateId: null },
      data: { defaultLeaseTemplateId: row.id },
    });
    return toDefinition(row);
  });
}

export type TemplateSummary = TemplateDefinition & {
  usageCount: number;
  /** Edits that are not published yet. */
  hasDraft: boolean;
  updatedAt: string;
  /** How many homes start their next lease from it. */
  homes: number;
};
export type TemplateProperty = {
  id: string;
  name: string;
  state: string;
  /** The one that was chosen for it. */
  defaultLeaseTemplateId: string | null;
  homes: number;
  /** The one its next lease starts from. */
  template: { id: string; name: string } | null;
  /** The one it would start from without a choice of its own. */
  usual: string | null;
};
export type TemplateList = {
  templates: TemplateSummary[];
  /** Those that were put away, the last one first. */
  archived: TemplateSummary[];
  properties: TemplateProperty[];
  standardId: string;
};

/** Every template, with drafts of new ones, and where each one is used. */
export async function listTemplates(
  organizationId: string,
  client: PrismaClient = db,
): Promise<TemplateList> {
  const standard = await ensureStandardTemplate(organizationId, client);
  const [all, found] = await Promise.all([
    client.leaseTemplate.findMany({
      where: { organizationId },
      include: { ...include, _count: { select: { leases: true } } },
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
    }),
    client.property.findMany({
      where: { organizationId, archivedAt: null },
      select: {
        id: true,
        name: true,
        state: true,
        defaultLeaseTemplateId: true,
        _count: { select: { units: { where: { status: { not: 'ARCHIVED' } } } } },
      },
      orderBy: { name: 'asc' },
    }),
  ]);
  const rows = all.filter(({ archivedAt }) => !archivedAt);
  const properties = found.map(({ _count, ...chosen }): TemplateProperty => {
    // One that was put away counts again once it is back.
    const own = rows.find(({ id }) => id === chosen.defaultLeaseTemplateId);
    const property = { ...chosen, defaultLeaseTemplateId: own?.id ?? null };
    const starts = defaultTemplate(rows, property, standard.id);
    const without = { ...property, defaultLeaseTemplateId: null };
    return {
      ...property,
      homes: _count.units,
      template: starts ? { id: starts.id, name: starts.name } : null,
      usual: defaultTemplate(rows, without, standard.id)?.id ?? null,
    };
  });
  const summary = (row: (typeof all)[number]): TemplateSummary => ({
    ...toDefinition(row),
    // A template that was never published has only its draft to show.
    ...(row.version === 0 && row.draft ? cleanContent(row.draft) : {}),
    usageCount: row._count.leases,
    hasDraft: row.draft !== null,
    updatedAt: (row.draftSavedAt ?? row.updatedAt).toISOString(),
    homes: properties
      .filter(({ template }) => template?.id === row.id)
      .reduce((sum, { homes }) => sum + homes, 0),
  });
  return {
    standardId: standard.id,
    properties,
    templates: rows.map(summary),
    archived: all
      .filter(({ archivedAt }) => archivedAt)
      .sort((a, b) => Number(b.archivedAt) - Number(a.archivedAt))
      .map(summary),
  };
}

/** The property's own default, else the lease written for its state, else the standard one. */
export function defaultTemplate<T extends { id: string; version: number; state?: string | null }>(
  templates: T[],
  property: { state: string; defaultLeaseTemplateId: string | null } | undefined,
  standardId: string,
): T | undefined {
  const published = templates.filter((template) => template.version > 0);
  const state = stateCode(property?.state);
  return (
    published.find((template) => template.id === property?.defaultLeaseTemplateId) ??
    (state ? published.find((template) => template.state === state) : undefined) ??
    published.find((template) => template.id === standardId) ??
    published[0]
  );
}

export async function getTemplate(
  organizationId: string,
  id: string,
  client: PrismaClient = db,
): Promise<TemplateDefinition | null> {
  const row = await client.leaseTemplate.findFirst({
    where: { id, organizationId, ...offered },
    include,
  });
  return row ? toDefinition(row) : null;
}

export type EditableTemplate = {
  id: string;
  version: number;
  /** What new leases use; null until the first publish. */
  published: TemplateContent | null;
  /** What the editor opens: the draft when there is one. */
  content: TemplateContent;
  hasDraft: boolean;
  revision: number;
  savedAt: string;
  savedBy: string | null;
  usageCount: number;
};

export async function templateForEditing(
  organizationId: string,
  id: string,
  client: PrismaClient = db,
): Promise<EditableTemplate | null> {
  const row = await client.leaseTemplate.findFirst({
    where: { id, organizationId },
    include: { ...include, _count: { select: { leases: true } } },
  });
  if (!row) return null;
  const published = row.version > 0 ? rowContent(row) : null;
  return {
    id: row.id,
    version: row.version,
    published,
    content: row.draft ? cleanContent(row.draft) : (published ?? rowContent(row)),
    hasDraft: row.draft !== null,
    revision: row.draftRevision,
    savedAt: (row.draftSavedAt ?? row.updatedAt).toISOString(),
    savedBy: row.draftSavedBy,
    usageCount: row._count.leases,
  };
}

/** A lease that comes with the app: for one state, or for any. */
export type ReadyMade = { kind: 'general' } | { kind: 'state'; state: string };
export type TemplateSource =
  | ReadyMade
  | { kind: 'copy'; templateId: string }
  | { kind: 'content'; content: unknown }
  | { kind: 'blank' };

function readyMade(source: ReadyMade): TemplateContent {
  if (source.kind === 'general') return genericContent('General lease');
  const state = stateCode(source.state);
  if (!state) throw new TemplateError('Choose a state.');
  return stateLease(state);
}

/** "Texas lease", then "Texas lease 2", so two templates never share a name. */
async function freeName(tx: Tx, organizationId: string, wanted: string): Promise<string> {
  const taken = new Set(
    (await tx.leaseTemplate.findMany({ where: { organizationId }, select: { name: true } })).map(
      ({ name }) => name.toLowerCase(),
    ),
  );
  let name = wanted;
  for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${wanted} ${n}`;
  return name;
}

export async function createTemplate(
  organizationId: string,
  source: TemplateSource,
  by: string | null,
  client: PrismaClient = db,
): Promise<{ id: string }> {
  return client.$transaction(async (tx) => {
    if (source.kind === 'blank') {
      const name = await freeName(tx, organizationId, 'Untitled lease');
      const content: TemplateContent = { ...genericContent(name), items: [] };
      return tx.leaseTemplate.create({
        data: {
          organizationId,
          ...columns(content),
          version: 0,
          draft: json(content),
          draftSavedAt: new Date(),
          draftSavedBy: by,
        },
        select: { id: true },
      });
    }
    let content: TemplateContent;
    if (source.kind === 'general' || source.kind === 'state') content = readyMade(source);
    else if (source.kind === 'copy') {
      const row = await tx.leaseTemplate.findFirst({
        where: { id: source.templateId, organizationId },
        include,
      });
      if (!row) throw notFound();
      const original =
        row.version === 0 && row.draft ? cleanContent(row.draft) : rowContent(row);
      content = { ...original, name: `Copy of ${original.name}`.slice(0, 110) };
    } else content = cleanContent(source.content);
    content = finishContent({
      ...content,
      name: await freeName(tx, organizationId, content.name.trim() || 'Untitled lease'),
    });
    const [problem] = contentProblems(content);
    if (problem) throw new TemplateError(problem.message);
    const { id } = await insertTemplate(tx, organizationId, content, by);
    return { id };
  });
}

/** A template that reads exactly like a ready-made lease: the one there is, or a new one. */
export async function readyTemplate(
  organizationId: string,
  source: ReadyMade,
  by: string | null,
  client: PrismaClient = db,
): Promise<{ id: string }> {
  const { items, ...wanted } = finishContent(cleanContent(readyMade(source)));
  const rows = await client.leaseTemplate.findMany({
    where: { organizationId, state: wanted.state, ...offered },
    include,
    orderBy: { createdAt: 'asc' },
  });
  const rest = (content: Omit<TemplateContent, 'items'>) => ({ ...content, name: '', items: [] });
  const same = rows.find(
    (row) => sameWording(row.items, items) && sameContent(rest(rowContent(row)), rest(wanted)),
  );
  return same ? { id: same.id } : createTemplate(organizationId, source, by, client);
}

/** Someone else saved first; their work is returned so the manager can choose. */
export type TemplateConflict = { conflict: EditableTemplate };
export type DraftSaved = { revision: number; savedAt: string; hasDraft: boolean };

async function conflictWith(organizationId: string, id: string, client: PrismaClient) {
  const theirs = await templateForEditing(organizationId, id, client);
  if (!theirs) throw notFound();
  return { conflict: theirs };
}

/**
 * Saves unpublished edits. Leases keep using the published version. `revision` is the one the
 * editor last saw; if it has moved on, nothing is written. The name is only for finding the
 * template, so a new one applies straight away.
 */
export async function saveTemplateDraft(
  organizationId: string,
  id: string,
  input: { content: unknown; revision: number; by: string | null },
  client: PrismaClient = db,
): Promise<DraftSaved | TemplateConflict> {
  const content = cleanContent(input.content);
  const row = await client.leaseTemplate.findFirst({ where: { id, organizationId }, include });
  if (!row) throw notFound();
  const name = content.name.trim().slice(0, LIMITS.name) || row.name;
  // Undoing every edit leaves nothing to publish.
  const hasDraft =
    row.version === 0 || !sameContent({ ...content, name }, { ...rowContent(row), name });
  const savedAt = new Date();
  const { count } = await client.leaseTemplate.updateMany({
    where: { id, organizationId, draftRevision: input.revision, version: row.version },
    data: {
      name,
      draft: hasDraft ? json(content) : Prisma.DbNull,
      draftRevision: { increment: 1 },
      draftSavedAt: hasDraft ? savedAt : null,
      draftSavedBy: hasDraft ? input.by : null,
    },
  });
  if (!count) return conflictWith(organizationId, id, client);
  return { revision: input.revision + 1, savedAt: savedAt.toISOString(), hasDraft };
}

export type PublishResult =
  | { template: EditableTemplate }
  | { problems: ContentProblem[] }
  | TemplateConflict;

/** Makes the saved draft the version every new lease uses. */
export async function publishTemplate(
  organizationId: string,
  id: string,
  input: { revision: number; by: string | null },
  client: PrismaClient = db,
): Promise<PublishResult> {
  const outcome = await client.$transaction(async (tx) => {
    // Claiming the revision also locks the row against a second publish.
    const { count } = await tx.leaseTemplate.updateMany({
      where: { id, organizationId, draftRevision: input.revision },
      data: { draftRevision: { increment: 1 } },
    });
    if (!count) return 'conflict' as const;
    const row = await tx.leaseTemplate.findUniqueOrThrow({ where: { id }, include });
    if (!row.draft) return 'published' as const;
    const content = finishContent(cleanContent(row.draft));
    const problems = contentProblems(content);
    if (problems.length) {
      // Nothing changed, so the editor's revision stays good.
      await tx.leaseTemplate.update({
        where: { id },
        data: { draftRevision: input.revision },
      });
      return { problems };
    }
    await writeVersion(tx, row, content, input.by);
    return 'published' as const;
  });
  if (outcome === 'conflict') return conflictWith(organizationId, id, client);
  if (typeof outcome === 'object') return outcome;
  const template = await templateForEditing(organizationId, id, client);
  if (!template) throw notFound();
  return { template };
}

export type VersionSummary = {
  version: number;
  name: string;
  publishedAt: string;
  publishedBy: string | null;
};

/** Published versions, newest first. */
export async function templateVersions(
  organizationId: string,
  id: string,
  client: PrismaClient = db,
): Promise<VersionSummary[]> {
  const [row, versions] = await Promise.all([
    client.leaseTemplate.findFirst({ where: { id, organizationId } }),
    client.leaseTemplateVersion.findMany({
      where: { templateId: id, organizationId },
      select: { version: true, name: true, publishedAt: true, publishedBy: true },
      orderBy: { version: 'desc' },
    }),
  ]);
  if (!row) throw notFound();
  const list = versions.map((entry) => ({ ...entry, publishedAt: entry.publishedAt.toISOString() }));
  // Published before history was kept; its content is the template itself.
  if (row.version > 0 && !list.some((entry) => entry.version === row.version))
    list.unshift({
      version: row.version,
      name: row.name,
      publishedAt: row.updatedAt.toISOString(),
      publishedBy: null,
    });
  return list;
}

export async function templateVersion(
  organizationId: string,
  id: string,
  version: number,
  client: PrismaClient = db,
): Promise<TemplateContent> {
  const kept = await client.leaseTemplateVersion.findFirst({
    where: { templateId: id, organizationId, version },
  });
  if (kept) return cleanContent(kept.content);
  const row = await client.leaseTemplate.findFirst({
    where: { id, organizationId, version },
    include,
  });
  if (!row) throw new TemplateError('That version is no longer available.');
  return rowContent(row);
}

/**
 * The template each of these properties starts its next lease from. Without one of its own (null) it
 * goes by its state again.
 */
export async function chooseTemplates(
  organizationId: string,
  choices: Record<string, string | null>,
  client: PrismaClient = db,
): Promise<void> {
  const wanted = [...new Set(Object.values(choices))];
  const ids = wanted.filter((id) => id !== null);
  await client.$transaction(async (tx) => {
    const templates = await tx.leaseTemplate.findMany({
      where: { organizationId, id: { in: ids }, archivedAt: null },
      select: { version: true },
    });
    if (templates.length !== ids.length) throw notFound();
    if (templates.some(({ version }) => version === 0))
      throw new TemplateError('Publish this template before using it for a property.');
    for (const defaultLeaseTemplateId of wanted) {
      const chosen = Object.keys(choices).filter((id) => choices[id] === defaultLeaseTemplateId);
      const { count } = await tx.property.updateMany({
        where: { organizationId, id: { in: chosen } },
        data: { defaultLeaseTemplateId },
      });
      if (count !== chosen.length) throw new TemplateError('Property not found.');
    }
  });
}

/**
 * Puts a template away, or brings it back. No new lease starts from one that was put away, and the
 * properties it was chosen for use another. Once it is back they have it again.
 */
export async function archiveTemplate(
  organizationId: string,
  id: string,
  archived: boolean,
  client: PrismaClient = db,
): Promise<void> {
  // Not through the client: `updatedAt` says when its wording was last written.
  const count = await client.$executeRaw`
    UPDATE "LeaseTemplate" SET "archivedAt" = ${archived ? new Date() : null}::timestamp
    WHERE "id" = ${id} AND "organizationId" = ${organizationId}`;
  if (!count) throw notFound();
}

/** Leases keep the template they were written from; properties go back to the automatic choice. */
export async function deleteTemplate(
  organizationId: string,
  templateId: string,
  client: PrismaClient = db,
): Promise<void> {
  await client.$transaction(async (tx) => {
    if (await tx.lease.count({ where: { organizationId, templateId } }))
      throw new TemplateError('This template is in use by a lease.');
    await tx.property.updateMany({
      where: { organizationId, defaultLeaseTemplateId: templateId },
      data: { defaultLeaseTemplateId: null },
    });
    await tx.leaseTemplate.deleteMany({ where: { id: templateId, organizationId } });
  });
}
