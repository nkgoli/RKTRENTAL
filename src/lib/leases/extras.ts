import { isDeepStrictEqual } from 'node:util';
import type { Prisma, PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { isSigned } from '@/lib/esign/types';
import { refreshLeaseTerms } from '@/lib/lease-create/lease-terms';
import {
  addMonths,
  formatUsd,
  rentFrom,
  rentTerms,
  type Cents,
  type RentExtra,
  type RentSchedule,
} from '@/lib/ledger/core';
import {
  changedSince,
  extraStamp,
  firstDayOf,
  firstMonthOf,
  keptOn,
  lastDayOf,
  leftWith,
  monthsToChoose,
  withParts,
  type ExtraMonths,
} from '@/lib/ledger/extras';
import type { ExtraInput } from '@/lib/ledger/payment-input';
import {
  extrasColumn,
  homeLeases,
  lockLedger,
  ONE_AT_A_TIME,
  postRent,
  rentSchedule,
  toLedgerCharge,
} from '@/lib/ledger/store';
import { newId } from '@/lib/new-id';
import { formatDate } from '@/lib/properties/format';
import { agreementText, renewedLeaseId } from './core';
import { LeaseServiceError } from './error';
import { recordLeaseEvents } from './events';
import { fitRent } from './rent';
import { lockUnit } from './service';
import { loadStay } from './tenancy';
import { askAgain, OwedChanges, owedToday } from './terms';

/**
 * What is charged with the rent of a lease that runs, like parking, or taken off it: added, changed and
 * removed by hand, from a month on or all along. The rent of those months follows, and so do the leases
 * that go on with this one, also one that is still being written. How it counts is in `ledger/extras.ts`.
 */

type Tx = Prisma.TransactionClient;

/** The one that is changed, as whoever changes it saw it (`extraStamp`), and since when that counts. */
export type ExtraChosen = {
  id: string;
  was: string;
  /** The month that the change begins with. Null for all along. */
  since: string | null;
};

type Options = {
  actorName?: string | null;
  /** Somebody has seen what this does to the money that is owed. If not, `OwedChanges` tells them. */
  confirmed?: boolean;
  client?: PrismaClient;
  now?: Date;
};

type Change = {
  /** The one it is about. Null for a new one. */
  was: RentExtra | null;
  /** What there is in its place. */
  parts: RentExtra[];
  /** The change, in the words of the lease's activity. */
  words: string;
};

const amountText = (cents: Cents) => (cents < 0 ? `${formatUsd(-cents)} off` : formatUsd(cents));
const fromText = (lease: RentSchedule, month: string | null) =>
  month && month > firstMonthOf(lease) ? ` from ${formatDate(firstDayOf(lease, month))}` : '';
const untilText = (lease: RentSchedule, month: string | null) =>
  month ? ` until ${formatDate(lastDayOf(lease, month))}` : '';

/** The first and the last month have to be in this order, and rent is charged for the first of them. */
function assertMonths(lease: RentSchedule, { from, until }: Pick<ExtraInput, 'from' | 'until'>) {
  const first = firstMonthOf(lease);
  if (from && from > first && !rentFrom(lease, firstDayOf(lease, from)))
    throw new LeaseServiceError('Choose a month.', 'from');
  const start = from && from > first ? from : first;
  if (until && until < start) throw new LeaseServiceError('This is before it starts.', 'until');
}

/** More than the rent can't be taken off it. */
function assertLeft(lease: RentSchedule, { was, parts }: Change) {
  for (const { id, cents } of parts) {
    const left = cents < 0 && cents !== was?.cents ? leftWith(lease, id) : 0;
    if (left < 0)
      throw new LeaseServiceError(`At most ${formatUsd(Math.max(0, left - cents))}.`, 'amount');
  }
}

/** What becomes of the extras of a lease with that change. Null where they stay as they are. */
function extrasWith(
  lease: Parameters<typeof withParts>[0],
  { was, parts }: Change,
): RentExtra[] | null {
  const extras = withParts(lease, was, parts);
  return extras && !isDeepStrictEqual(extras, lease.extras) ? extras : null;
}

/** Everything changes together, on this lease and on those after it for the same people. */
async function change(
  organizationId: string,
  leaseId: string,
  changeOf: (lease: RentSchedule) => Change | null,
  { actorName, confirmed = true, client = db, now = new Date() }: Options,
): Promise<void> {
  await client.$transaction(async (tx) => {
    const home = await tx.lease.findFirst({
      where: { id: leaseId, organizationId },
      select: { unitId: true },
    });
    if (!home) throw new LeaseServiceError('Lease not found.');
    // One that begins at the same moment waits, and takes it from here.
    await lockUnit(tx, organizationId, home.unitId);
    const stay = await loadStay(tx, organizationId, leaseId);
    const own = stay.findIndex(({ id }) => id === leaseId);
    const ids = stay.slice(own).flatMap(({ id, status }) => (status === 'ACTIVE' ? [id] : []));
    if (own < 0 || ids[0] !== leaseId)
      throw new LeaseServiceError('Only for a lease that is active.');
    for (const id of ids) await lockLedger(tx, organizationId, id);
    const leases = await tx.lease.findMany({
      where: { organizationId, id: { in: ids } },
      omit: agreementText,
      orderBy: { startDate: 'asc' },
      include: { unit: { select: { leases: homeLeases } } },
    });
    const changed = changeOf(rentSchedule(leases[0]));
    if (!changed) return;
    const owed = { before: 0, after: 0 };
    for (const lease of leases) {
      const before = rentSchedule(lease);
      const extras = extrasWith(before, changed);
      if (!extras) continue;
      const after = { ...before, extras };
      assertLeft(after, changed);
      const cents = await write(tx, organizationId, { before, after, now });
      owed.before += cents.before;
      owed.after += cents.after;
      // What is out to be signed says what was charged yesterday: it is voided, and can be sent again.
      if (!isSigned(lease.eSignStatus ?? '')) {
        await refreshLeaseTerms(tx, organizationId, lease.id);
        await askAgain(tx, organizationId, lease.id, now);
      }
      await recordLeaseEvents(tx, organizationId, lease.id, [
        { kind: 'NOTE', area: 'MONEY', actorName, message: changed.words },
      ]);
    }
    if (!confirmed && owed.before !== owed.after) throw new OwedChanges(owed.before, owed.after);
    await changeDrafts(tx, organizationId, { unitId: home.unitId, ids }, changed);
  }, ONE_AT_A_TIME);
}

/** The renewals of some leases that are still being written. */
async function changeDrafts(
  tx: Tx,
  organizationId: string,
  { unitId, ids }: { unitId: string; ids: readonly string[] },
  changed: Change,
): Promise<void> {
  const drafts = await tx.lease.findMany({
    where: { organizationId, unitId, status: 'DRAFT' },
    include: { draft: { select: { data: true } } },
  });
  for (const draft of drafts) {
    if (!ids.includes(renewedLeaseId(draft) ?? '')) continue;
    const extras = extrasWith({ ...rentTerms(draft), startDate: draft.startDate }, changed);
    if (!extras) continue;
    await tx.lease.updateMany({
      where: { id: draft.id, organizationId, status: 'DRAFT' },
      data: extrasColumn(extras),
    });
    await refreshLeaseTerms(tx, organizationId, draft.id);
  }
}

/** One of the leases, with its rent. Says what was open on it before and after that. */
async function write(
  tx: Tx,
  organizationId: string,
  { before, after, now }: { before: RentSchedule; after: RentSchedule; now: Date },
): Promise<{ before: Cents; after: Cents }> {
  const { id } = after;
  await postRent(tx, organizationId, before, now);
  const owed = await owedToday(tx, organizationId, id, now);
  await tx.lease.updateMany({ where: { id, organizationId }, data: extrasColumn(after.extras) });
  const from = changedSince(before, after.extras);
  if (from === undefined) return { before: owed, after: owed };
  await fitRent(tx, organizationId, after, { change: { was: before, from }, now });
  await postRent(tx, organizationId, after, now);
  return { before: owed, after: await owedToday(tx, organizationId, id, now) };
}

/** The one that somebody has in front of them, unless it is another by now. */
function chosen(lease: RentSchedule, { id, was }: ExtraChosen): RentExtra {
  const extra = lease.extras.find((one) => one.id === id);
  if (!extra || extraStamp(extra) !== was)
    throw new LeaseServiceError('This has changed since. Reload the page.');
  return extra;
}

/** Its id is up to whoever asks: the same again, like a second press of Save, adds nothing. */
export const addExtra = (
  organizationId: string,
  leaseId: string,
  extra: RentExtra,
  options: Options = {},
): Promise<void> =>
  change(
    organizationId,
    leaseId,
    (lease) => {
      assertMonths(lease, extra);
      const { id, name, cents, from, until } = extra;
      if (lease.extras.some((one) => one.id === id)) {
        chosen(lease, { id, was: extraStamp(keptOn(lease, extra) ?? extra), since: null });
        return null;
      }
      const when = `${fromText(lease, from)}${untilText(lease, until)}`;
      return {
        was: null,
        parts: [extra],
        words: `${name} added: ${amountText(cents)} a month${when}`,
      };
    },
    options,
  );

/**
 * Says something else about one. Where that counts from a later month on, the months before it stay
 * as they are, as one of their own that is over by then.
 */
export const changeExtra = (
  organizationId: string,
  leaseId: string,
  extra: ExtraChosen,
  input: ExtraInput,
  options: Options = {},
): Promise<void> =>
  change(
    organizationId,
    leaseId,
    (lease) => {
      const was = chosen(lease, extra);
      assertMonths(lease, input);
      const { name, cents, from, until } = input;
      const first = firstMonthOf(lease);
      const start = from && from > first ? from : first;
      const isLater = cents !== was.cents && extra.since && extra.since > start;
      const since = isLater ? extra.since : null;
      if (since && ((until && since > until) || !rentFrom(lease, firstDayOf(lease, since))))
        throw new LeaseServiceError('Choose a month.', 'since');
      const now = { name, cents, until };
      const words = [
        ...(name === was.name ? [] : [`${was.name} is now ${name}`]),
        ...(cents === was.cents
          ? []
          : [`${name} ${amountText(was.cents)} → ${amountText(cents)}${fromText(lease, since)}`]),
        ...(start === (was.from && was.from > first ? was.from : first)
          ? []
          : [`${name} starts ${formatDate(firstDayOf(lease, start))}`]),
        ...(until === was.until
          ? []
          : [until ? `${name} ends ${formatDate(lastDayOf(lease, until))}` : `${name} has no end`]),
      ];
      if (!words.length) return null;
      return {
        was,
        parts: since
          ? [
              { ...was, from, until: addMonths(since, -1) },
              { id: newId(), ...now, from: since },
            ]
          : [{ id: was.id, ...now, from }],
        words: words.join(' · '),
      };
    },
    options,
  );

/** Takes one off, from a month on or as if it had never been there. */
export const removeExtra = (
  organizationId: string,
  leaseId: string,
  extra: ExtraChosen,
  options: Options = {},
): Promise<void> =>
  change(
    organizationId,
    leaseId,
    (lease) => {
      const was = chosen(lease, extra);
      const { since } = extra;
      const last = since && since > (was.from ?? firstMonthOf(lease)) ? addMonths(since, -1) : null;
      if (last && was.until && last >= was.until)
        throw new LeaseServiceError('Choose a month.', 'since');
      return {
        was,
        parts: last ? [{ ...was, until: last }] : [],
        words: `${was.name} removed${last ? fromText(lease, since) : ''}`,
      };
    },
    options,
  );

/** What there is to choose from for a lease, before anything is said about it. */
export type ExtraChoices = ExtraMonths & {
  /** It is out to be signed, so it would have to be sent again. */
  sent: boolean;
};

/** The months that one can begin or end with. None for a lease that isn't active. */
export async function extraChoices(
  organizationId: string,
  leaseId: string,
  { client = db, now = new Date() }: Pick<Options, 'client' | 'now'> = {},
): Promise<ExtraChoices | null> {
  const lease = await client.lease.findFirst({
    where: { id: leaseId, organizationId, status: 'ACTIVE' },
    omit: agreementText,
    include: {
      charges: { where: { kind: 'RENT' } },
      unit: { select: { leases: homeLeases } },
      agreements: { where: { supersededAt: null }, select: { id: true } },
    },
  });
  return (
    lease && {
      ...monthsToChoose(rentSchedule(lease), lease.charges.map(toLedgerCharge), now),
      sent: !isSigned(lease.eSignStatus ?? '') && lease.agreements.length > 0,
    }
  );
}
