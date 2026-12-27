import type { Prisma, PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { longDate } from '@/lib/lease-create/format';
import { lock, ONE_AT_A_TIME } from '@/lib/ledger/store';
import { keptOf, recordOf, withFiles, type KeptFile, type NewFile } from '@/lib/storage/attached';
import { getStorage } from '@/lib/storage/config';
import { removeStored } from '@/lib/storage/remove';
import type { StorageAdapter } from '@/lib/storage/types';
import { filesProblem, MOST_FILES, type RuleProblems, type Where } from './core';
import { countsFor, rentedHomes, ruleRow, type Rented, type RuleRow } from './counts';
import type { RuleInput } from './input';
import { mailKey } from './told';

/**
 * House rules as a landlord makes, changes and removes them. What tenants signed is not touched by
 * any of it. Each lease that a rule counts for has it in its activity.
 */

type Tx = Prisma.TransactionClient;
/** Whoever does it, for the record. */
type Actor = { organizationId: string; name: string };
type Options = { client?: PrismaClient; now?: Date };

/** Why a rule can't be saved: something in its form, or as a whole. */
export class RuleError extends Error {
  constructor(
    readonly problems: RuleProblems,
    message = '',
  ) {
    super(message || Object.values(problems).join(' '));
    this.name = 'RuleError';
  }
}
const gone = () => new RuleError({}, 'This rule is gone. Reload the page.');

/** One landlord's rules change one after another. */
const inTurn = <T>(client: PrismaClient, organizationId: string, run: (tx: Tx) => Promise<T>) =>
  client.$transaction(async (tx) => {
    await lock(tx, `rules:${organizationId}`);
    return run(tx);
  }, ONE_AT_A_TIME);

const findRule = (tx: Tx, organizationId: string, id: string) =>
  tx.houseRule.findFirst({ where: { id, organizationId }, select: ruleRow });

/** In the activity of these leases. */
async function record(tx: Tx, actor: Actor, homes: readonly Rented[], message: string, now: Date) {
  await tx.leaseEvent.createMany({
    data: homes.map(({ id: leaseId }) => ({
      organizationId: actor.organizationId,
      leaseId,
      kind: 'NOTE' as const,
      actorName: actor.name,
      message,
      createdAt: now,
    })),
  });
}
const added = ({ title, startsOn }: Pick<RuleRow, 'title' | 'startsOn'>) =>
  `House rule added: ${title}, from ${longDate(startsOn)}`;
const removed = ({ title }: Pick<RuleRow, 'title'>) => `House rule removed: ${title}`;

/** A building of the landlord's, or a lease that somebody rents under. */
async function mayStand(
  tx: Tx,
  organizationId: string,
  { propertyId, leaseId }: Where,
  homes: readonly Rented[],
): Promise<void> {
  const known = leaseId
    ? homes.some(({ id }) => id === leaseId)
    : !propertyId || (await tx.property.count({ where: { id: propertyId, organizationId } })) > 0;
  if (!known) throw new RuleError({ place: 'Choose where it applies.' });
}

/** Of the same stay, whichever of its leases is named. */
const isSamePlace = (before: Where, after: Where, homes: readonly Rented[]) =>
  before.propertyId === after.propertyId &&
  (before.leaseId === after.leaseId ||
    homes.some(
      ({ stay }) =>
        before.leaseId !== null &&
        after.leaseId !== null &&
        stay.includes(before.leaseId) &&
        stay.includes(after.leaseId),
    ));

const isSameList = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((one, index) => one === b[index]);

async function kept(organizationId: string, file: NewFile): Promise<KeptFile> {
  const found = await keptOf(organizationId, 'rule', file);
  if (typeof found === 'object') return found;
  throw new RuleError({
    files:
      found === 'kind'
        ? `“${file.name}” isn’t a PDF, a Word file or a photo.`
        : `“${file.name}” can’t be read. Choose another photo.`,
  });
}

export type SavedRule = {
  id: string;
  /** Tenants are about to get an email. */
  told: boolean;
};

/**
 * Adds a rule, or changes one. Sent again with the same key, a new one is still one rule. Where
 * nothing is different, nothing happens: tenants aren't told again what they know.
 */
export async function saveRule(
  actor: Actor,
  id: string | null,
  { title, text, where, startsOn, keep, tell }: RuleInput,
  { files = [], key }: { files?: readonly NewFile[]; key: string },
  {
    client = db,
    now = new Date(),
    storage = getStorage(),
  }: Options & { storage?: Pick<StorageAdapter, 'put' | 'delete'> } = {},
): Promise<SavedRule> {
  const { organizationId } = actor;
  if (!/^[\w-]{16,64}$/.test(key)) throw gone();
  const wrong = filesProblem(files.map(({ name, body }) => ({ name, size: body.byteLength })));
  if (wrong) throw new RuleError({ files: wrong });
  const store: KeptFile[] = [];
  for (const file of files) store.push(await kept(organizationId, file));

  const { left = [], ...saved } = await withFiles(store, storage, (away) =>
    inTurn(client, organizationId, async (tx): Promise<SavedRule & { left?: string[] }> => {
      const homes = await rentedHomes(tx, organizationId, now);
      const ofHere = (rule: Parameters<typeof countsFor>[0]) =>
        homes.filter((home) => countsFor(rule, home));
      const documents = (houseRuleId: string, from: number) =>
        tx.document.createMany({
          data: store.map((file, index) => ({
            ...recordOf(file, from + index),
            organizationId,
            houseRuleId,
            createdAt: now,
          })),
        });
      const content = { title, text, startsOn };

      if (!id) {
        const before = await tx.houseRule.findUnique({
          where: { organizationId_sendKey: { organizationId, sendKey: key } },
          select: { id: true, told: true },
        });
        if (before) {
          await away();
          return { id: before.id, told: before.told > 0 };
        }
        await mayStand(tx, organizationId, where, homes);
        const rule = await tx.houseRule.create({
          data: {
            organizationId,
            ...where,
            ...content,
            sendKey: key,
            changedAt: now,
            createdAt: now,
            ...(tell && { told: 1, noticedAt: now }),
          },
          select: ruleRow,
        });
        await documents(rule.id, 0);
        await record(tx, actor, ofHere(rule), added(rule), now);
        return { id: rule.id, told: tell };
      }

      const rule = await findRule(tx, organizationId, id);
      if (!rule || rule.removedAt) throw gone();
      const own = rule.files.map((file) => file.id);
      // One that somebody else has taken off in the meantime can't be kept any more.
      const staying = own.filter((file) => keep.includes(file));
      if (staying.length + store.length > MOST_FILES)
        throw new RuleError({ files: `A rule can have up to ${MOST_FILES} files.` });
      if (!text && !staying.length && !store.length)
        throw new RuleError({ text: 'Write the rule or add a file.' });
      const there = isSamePlace(rule, where, homes);
      if (!there) await mayStand(tx, organizationId, where, homes);
      const says =
        rule.title !== title ||
        rule.text !== text ||
        rule.startsOn.getTime() !== startsOn.getTime() ||
        store.length > 0 ||
        !isSameList(own, staying);
      const other = says || !there;
      const version = rule.version + (other ? 1 : 0);
      const telling = tell && rule.told !== version;

      const left = await tx.document.findMany({
        where: { organizationId, houseRuleId: id, id: { notIn: staying } },
        select: { storageKey: true },
      });
      await tx.document.deleteMany({
        where: { organizationId, houseRuleId: id, id: { notIn: staying } },
      });
      // After those that are there: every change that brings files makes it another version.
      await documents(id, version * MOST_FILES);
      const after = await tx.houseRule.update({
        where: { id_organizationId: { id, organizationId } },
        data: {
          ...content,
          ...(!there && where),
          version,
          ...(other && { changedAt: now }),
          ...(telling && { told: version, noticedAt: now }),
        },
        select: ruleRow,
      });
      const [had, has] = [ofHere(rule), ofHere(after)];
      await record(
        tx,
        actor,
        had.filter((home) => !has.includes(home)),
        removed(rule),
        now,
      );
      await record(
        tx,
        actor,
        has.filter((home) => !had.includes(home)),
        added(after),
        now,
      );
      if (says)
        await record(
          tx,
          actor,
          has.filter((home) => had.includes(home)),
          `House rule changed: ${title}`,
          now,
        );
      return { id, told: telling, left: left.map(({ storageKey }) => storageKey) };
    }),
  );
  await removeStored(left, (storageKey) => storage.delete(storageKey));
  return saved;
}

/** It no longer counts. Whoever has been told of it hears that too, unless they aren't to. */
export async function removeRule(
  actor: Actor,
  id: string,
  { tell }: { tell: boolean },
  { client = db, now = new Date() }: Options = {},
): Promise<{ told: boolean }> {
  const { organizationId } = actor;
  return inTurn(client, organizationId, async (tx) => {
    const rule = await findRule(tx, organizationId, id);
    if (!rule) throw gone();
    if (rule.removedAt) return { told: false };
    const homes = await rentedHomes(tx, organizationId, now);
    const telling = tell && rule.told > 0;
    await tx.houseRule.update({
      where: { id_organizationId: { id, organizationId } },
      data: { removedAt: now, ...(telling && { noticedAt: now }) },
    });
    const had = homes.filter((home) => countsFor(rule, home));
    await record(tx, actor, had, removed(rule), now);
    return { told: telling };
  });
}

/** It counts again. Whoever has heard that it doesn't is told that it does. */
export async function putBackRule(
  actor: Actor,
  id: string,
  { client = db, now = new Date(), live = true }: Options & { live?: boolean } = {},
): Promise<{ told: boolean }> {
  const { organizationId } = actor;
  return inTurn(client, organizationId, async (tx) => {
    const rule = await findRule(tx, organizationId, id);
    if (!rule) throw gone();
    if (!rule.removedAt) return { told: false };
    const heard = await tx.emailDelivery.count({
      where: {
        organizationId,
        eventKey: mailKey(id, rule.version, true),
        status: { notIn: live ? ['FAILED', 'RECORDED'] : ['FAILED'] },
      },
    });
    const version = rule.version + 1;
    const after = await tx.houseRule.update({
      where: { id_organizationId: { id, organizationId } },
      data: {
        removedAt: null,
        ...(heard > 0 && { version, changedAt: now, told: version, noticedAt: now }),
      },
      select: ruleRow,
    });
    const homes = await rentedHomes(tx, organizationId, now);
    const has = homes.filter((home) => countsFor(after, home));
    await record(tx, actor, has, `House rule added again: ${rule.title}`, now);
    return { told: heard > 0 };
  });
}

/** Tells everybody who doesn't know yet what it says. */
export async function tellRule(
  { organizationId }: Pick<Actor, 'organizationId'>,
  id: string,
  { client = db, now = new Date() }: Options = {},
): Promise<void> {
  await inTurn(client, organizationId, async (tx) => {
    const rule = await findRule(tx, organizationId, id);
    if (!rule || rule.removedAt) throw gone();
    await tx.houseRule.update({
      where: { id_organizationId: { id, organizationId } },
      data: { told: rule.version, noticedAt: now },
    });
  });
}
