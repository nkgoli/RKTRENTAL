import { Prisma, type PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { listedTwice, ordinal } from '@/lib/lease-create/format';
import { refreshLeaseTerms, storedDraft } from '@/lib/lease-create/lease-terms';
import { endOptionDates } from '@/lib/lease-create/validation';
import {
  baseRentOn,
  baseTerms,
  computeBalance,
  dueDayOn,
  formatUsd,
  rentChanges,
  rentFrom,
  rentMonthOn,
  startOfUtcDay,
  toCents,
  type Cents,
  type RentStep,
} from '@/lib/ledger/core';
import { correctDeposit } from '@/lib/ledger/held-deposit';
import { chargesAgain, ensureFirstRent, heldDeposits } from '@/lib/ledger/lease-setup';
import { changeSetupCharges, type SetupAmounts } from '@/lib/ledger/setup-changes';
import { movedAlong, startingOn, storedRent, withoutChange, withRent } from '@/lib/ledger/steps';
import {
  firstRent,
  homeLeases,
  lockLedger,
  ONE_AT_A_TIME,
  postRent,
  rentSchedule,
  toLedgerCharge,
  toLedgerPayment,
} from '@/lib/ledger/store';
import { formatDate } from '@/lib/properties/format';
import { dateInput, nextLeaseStart, parseLeaseDate, renewedLeaseId } from './core';
import type { LeaseTermName } from './current';
import { LeaseServiceError } from './error';
import { recordLeaseEvents } from './events';
import { addRentSince, fitRent, isRentCharged, moveSetupCharges } from './rent';
import {
  assertAfterOthers,
  assertAvailable,
  lockUnit,
  overlapError,
  paidRent,
  takeOver,
  type Terms,
} from './service';

/**
 * Changing what a lease says by hand, also while it runs. Another rent or due day can count from a month
 * on, or all along. What is on the ledger follows, and so does the wording, unless both sides agreed in
 * writing: then the signatures under it stay, and the lease page says what has changed since.
 */

type Tx = Prisma.TransactionClient;

/** What it says by now. What isn't named stays. */
export type TermsUpdate = Partial<Omit<Terms, 'endDate'>> & {
  /** Null for one that goes from month to month: that has no last day. */
  endDate?: Date | null;
  term?: LeaseTermName;
  occupants?: string | null;
};

export type TermsOptions = {
  /** Since when another rent or due day counts: the first day of a month of rent, or null for all along. */
  from?: Date | null;
  /** What becomes of the signatures under it. With `ask`, whoever saves it has to say so first. */
  signatures?: 'keep' | 'again' | 'ask';
  actorName?: string | null;
  /** Somebody has seen what this does to the money that is owed. If not, `OwedChanges` tells them. */
  confirmed?: boolean;
};

/** Saved, somebody would owe another amount today than they do now. Below zero, it is their credit. */
export class OwedChanges extends Error {
  constructor(
    readonly before: Cents,
    readonly after: Cents,
  ) {
    super('This changes what is owed today.');
    this.name = 'OwedChanges';
  }
}

const withHome = {
  agreements: { select: { id: true }, take: 1 },
  draft: { select: { data: true } },
  tenants: { select: { tenant: { select: { name: true } } } },
  unit: { select: { leases: homeLeases } },
} satisfies Prisma.LeaseInclude;
type Lease = Prisma.LeaseGetPayload<{ include: typeof withHome }>;

const isSame = (one: Date, other: Date) => one.getTime() === other.getTime();

/** What a lease asks for from its first day on, by what it says now. */
const rentOf = (lease: Lease) => ({ ...baseTerms(lease), startDate: lease.startDate });

type NextRent = {
  steps: RentStep[];
  /** Since when it is another one: null for all along, nothing where it stays. */
  since?: Date | null;
  /** It is due on another day. */
  isTurn: boolean;
  /** The change, in the words of the lease's activity. */
  words: string[];
};

/** Another rent or due day, from a month on or all along. A draft has no months yet. */
function nextRent(lease: Lease, terms: TermsUpdate, from: Date | null, now: Date): NextRent {
  const today = startOfUtcDay(now);
  const was = rentOf(lease);
  const [rent, dueDay] = [baseRentOn(was, today), dueDayOn(was, today)];
  const rentCents = terms.monthlyRent === undefined ? rent : toCents(terms.monthlyRent);
  const { rentDueDay = dueDay, startDate = lease.startDate } = terms;
  const [isRaise, isTurn] = [rentCents !== rent, rentDueDay !== dueDay];
  const since = lease.status === 'ACTIVE' && from && from > startDate ? from : null;
  if (since && !isSame(rentMonthOn(was, since).from, since))
    throw new LeaseServiceError('Choose a day.', 'from');
  const update = {
    from: since,
    ...(isRaise && { rentCents }),
    ...(isTurn && { dueDay: rentDueDay }),
  };
  const words = [
    ...(isRaise ? [`Rent ${formatUsd(rent)} → ${formatUsd(rentCents)}`] : []),
    ...(isTurn ? [`Due ${ordinal(dueDay)} → ${ordinal(rentDueDay)}`] : []),
  ];
  return {
    steps: startingOn(withRent(was, update, today), startDate),
    since: words.length ? since : undefined,
    isTurn,
    words: words.map((text) => (since ? `${text} from ${formatDate(since)}` : text)),
  };
}

/** Its rent without a change that was planned for a day. */
function withoutPlanned(lease: Lease, day: Date, now: Date): NextRent {
  const today = startOfUtcDay(now);
  const was = rentOf(lease);
  const planned = rentChanges(was, today).find(({ from }) => isSame(from, day));
  if (!planned) throw new LeaseServiceError('This change is not planned any more.');
  const { rentCents, dueDay } = planned;
  const words = [
    ...(rentCents === null ? [] : [`Rent of ${formatUsd(rentCents)}`]),
    ...(dueDay === null ? [] : [`Due day ${ordinal(dueDay)}`]),
  ];
  return {
    steps: withoutChange(was, day, today),
    since: day,
    isTurn: dueDay !== null,
    words: words.map((text) => `${text} from ${formatDate(day)} taken back`),
  };
}

/** What the columns of a lease say with other terms. */
function nextColumns(lease: Lease, terms: TermsUpdate, { steps, isTurn }: NextRent, now: Date) {
  const { startDate = lease.startDate, term = lease.term } = terms;
  const { rentSteps, ...rent } = storedRent(steps, startOfUtcDay(now));
  const days = { ...baseTerms({ ...rent, rentSteps }), startDate };
  // A lease that goes from month to month only has its first month to end.
  const endDate =
    term === 'MONTHLY'
      ? parseLeaseDate(endOptionDates(dateInput(startDate), steps[0].dueDay).monthToMonth)
      : terms.endDate === undefined && lease.term !== 'MONTHLY'
        ? lease.endDate
        : terms.endDate;
  if (!endDate) throw new LeaseServiceError('Enter the last day.', 'endDate');
  if (endDate < startDate) throw new LeaseServiceError('This is before it starts.', 'endDate');

  const { monthlyFrom, chargedFrom } = lease;
  // Right after its end date is where it goes on by itself, wherever that is by now.
  const keepsOn =
    term === lease.term &&
    monthlyFrom &&
    monthlyFrom > endDate &&
    !isSame(monthlyFrom, nextLeaseStart(lease.endDate));
  // Rent that was charged from its first day on still is, unless that was months ago.
  const sooner =
    lease.status === 'ACTIVE' &&
    chargedFrom &&
    chargedFrom <= lease.startDate &&
    startDate < chargedFrom &&
    chargesAgain(startDate, now);
  const along = (day: Date) => (isTurn ? movedAlong(days, day) : day);
  return {
    ...rent,
    ...{ startDate, endDate, term, rentSteps },
    deposit: terms.deposit ?? lease.deposit,
    lateFee: terms.lateFee ?? lease.lateFee,
    graceDays: terms.graceDays ?? lease.graceDays,
    prorateFirstMonth: terms.prorateFirstMonth ?? lease.prorateFirstMonth,
    prorateLastMonth: terms.prorateLastMonth ?? lease.prorateLastMonth,
    moveInFee: terms.moveInFee ?? lease.moveInFee,
    petDeposit: terms.petDeposit ?? lease.petDeposit,
    occupants: terms.occupants === undefined ? lease.occupants : terms.occupants?.trim() || null,
    monthlyFrom: keepsOn ? along(monthlyFrom) : null,
    chargedFrom: sooner ? startDate : chargedFrom && along(chargedFrom),
  };
}

type Columns = ReturnType<typeof nextColumns>;
type Said = Omit<
  Columns,
  'monthlyRent' | 'rentDueDay' | 'rentSteps' | 'monthlyFrom' | 'chargedFrom'
>;

const endText = ({ endDate, term }: Pick<Columns, 'endDate' | 'term'>) =>
  term === 'MONTHLY'
    ? 'month to month'
    : `${formatDate(endDate)}${term === 'FIXED' ? '' : ', then month to month'}`;
const amount = (value: { toString(): string }) =>
  toCents(value) ? formatUsd(toCents(value)) : 'none';
const prorated = (isOn: boolean) => (isOn ? 'prorated' : 'not prorated');

/** Everything besides the rent, in the words of the lease's activity. */
const wordsOf = (lease: Said): Record<string, string> => ({
  Starts: formatDate(lease.startDate),
  Ends: endText(lease),
  'Late fee': amount(lease.lateFee),
  'Late after': lease.graceDays
    ? `${lease.graceDays} ${lease.graceDays === 1 ? 'day' : 'days'}`
    : 'the due day',
  Deposit: amount(lease.deposit),
  'Pet deposit': amount(lease.petDeposit),
  'Move-in fee': amount(lease.moveInFee),
  'First month': prorated(lease.prorateFirstMonth),
  'Last month': prorated(lease.prorateLastMonth),
  Occupants: lease.occupants?.trim() || 'none',
});

/** What is open on a lease by now, below zero where they paid more. */
export async function owedToday(tx: Tx, organizationId: string, leaseId: string, now: Date) {
  const where = { organizationId, leaseId };
  const [charges, payments] = await Promise.all([
    tx.charge.findMany({ where }),
    tx.payment.findMany({ where }),
  ]);
  const { outstandingCents, creditCents } = computeBalance(
    charges.map(toLedgerCharge),
    payments.map(toLedgerPayment),
    now,
  );
  return outstandingCents - creditCents;
}

/** The deposits and the fee that a lease asks for on top of what is held from the one before it. */
const asksFor = (
  lease: Record<keyof SetupAmounts, { toString(): string }>,
  held: Pick<SetupAmounts, 'deposit' | 'petDeposit'>,
): SetupAmounts => ({
  deposit: Math.max(0, toCents(lease.deposit) - held.deposit),
  petDeposit: Math.max(0, toCents(lease.petDeposit) - held.petDeposit),
  moveInFee: toCents(lease.moveInFee),
});

/** What is charged for the deposits and the fee, on this lease and on one that already renews it. */
async function changeDeposits(
  tx: Tx,
  organizationId: string,
  lease: Lease,
  columns: Columns,
  now: Date,
): Promise<void> {
  const renewed = renewedLeaseId(lease);
  const held = await heldDeposits(tx, organizationId, renewed);
  const [before, after] = [asksFor(lease, held), asksFor(columns, held)];
  // Nobody signed these terms here, so another deposit is one that was entered wrong.
  const isElsewhere = lease.eSignStatus === 'SIGNED_ELSEWHERE';
  if (isElsewhere)
    await correctDeposit(
      tx,
      organizationId,
      lease,
      { ...columns, deposit: String(columns.deposit) },
      now,
      {
        fromBefore: held.deposit,
        wasPaid: !renewed && !storedDraft(lease),
      },
    );
  await changeSetupCharges(
    tx,
    organizationId,
    { ...lease, startDate: columns.startDate },
    {
      before,
      after: isElsewhere ? { ...after, deposit: before.deposit } : after,
      now,
    },
  );

  const [was, is] = [lease, columns].map(({ deposit, petDeposit }) => ({
    deposit: toCents(deposit),
    petDeposit: toCents(petDeposit),
  }));
  if (was.deposit === is.deposit && was.petDeposit === is.petDeposit) return;
  const later = await tx.lease.findMany({
    where: {
      ...{ organizationId, unitId: lease.unitId, status: 'ACTIVE', id: { not: lease.id } },
      startDate: { gt: columns.startDate },
    },
    include: { draft: { select: { data: true } } },
  });
  for (const next of later)
    if (renewedLeaseId(next) === lease.id)
      await changeSetupCharges(tx, organizationId, next, {
        before: asksFor(next, was),
        after: asksFor(next, is),
        now,
      });
}

/** What is in the way of a lease is said about its first day. Here, another one can have moved. */
function atWhatMoved(error: unknown, { startDate, endDate }: TermsUpdate): never {
  if (error instanceof LeaseServiceError && error.field === 'startDate' && !startDate)
    throw new LeaseServiceError(error.message, endDate ? 'endDate' : undefined);
  throw error;
}

/** Everything it says about one lease changes together, or nothing does. */
async function change(
  organizationId: string,
  leaseId: string,
  terms: TermsUpdate,
  rentFor: (lease: Lease) => NextRent,
  client: PrismaClient,
  now: Date,
  { signatures, actorName, confirmed }: Omit<TermsOptions, 'from'>,
): Promise<void> {
  const where = { id: leaseId, organizationId };
  await client
    .$transaction(async (tx) => {
      const home = await tx.lease.findFirst({ where, select: { unitId: true } });
      if (!home) throw new LeaseServiceError('Lease not found.');
      await lockUnit(tx, organizationId, home.unitId);
      const lease = await tx.lease.findFirst({ where, include: withHome });
      if (!lease) throw new LeaseServiceError('Lease not found.');
      const isActive = lease.status === 'ACTIVE';
      if (!isActive && lease.status !== 'DRAFT')
        throw new LeaseServiceError('Only draft or active lease terms can be edited.');

      const rent = rentFor(lease);
      const columns = nextColumns(lease, terms, rent, now);
      const [before, after] = [wordsOf(lease), wordsOf(columns)];
      const others = Object.keys(after)
        .filter((name) => before[name] !== after[name])
        .map((name) => `${name} ${before[name]} → ${after[name]}`);
      if (!rent.words.length && !others.length) return;
      if (before.Occupants !== after.Occupants) {
        const names = lease.tenants.map(({ tenant }) => tenant.name).join(', ');
        const [twice] = listedTwice(columns.occupants ?? '', names);
        if (twice) throw new LeaseServiceError(`${twice} is already a tenant.`, 'occupants');
      }

      const { startDate, endDate } = columns;
      const { since } = rent;
      // What it says today changes, not only what it will say from a later month on.
      const isNow = others.length > 0 || !since || since <= now;
      // One marked signed without a record of it has nothing that could be signed again.
      const isSigned = lease.eSignStatus === 'SIGNED';
      const hasRecord = isSigned && lease.agreements.length > 0;
      if (hasRecord && isNow && signatures === 'ask')
        throw new LeaseServiceError('Choose one.', 'signatures');
      const keeps = isSigned && (!hasRecord || !isNow || signatures === 'keep');

      const moved = !isSame(startDate, lease.startDate);
      const was = rentSchedule(lease);
      const schedule = rentSchedule({ ...lease, ...columns });
      let [owed, charged] = [0, false];
      if (isActive) {
        await assertAvailable(tx, organizationId, lease.unitId, { startDate, endDate }, leaseId);
        if (startDate < lease.startDate)
          await assertAfterOthers(tx, organizationId, lease.unitId, startDate);
        if (since && !rentFrom(schedule, since))
          throw new LeaseServiceError('Choose a day.', 'from');
        await lockLedger(tx, organizationId, leaseId);
        await postRent(tx, organizationId, was, now);
        owed = await owedToday(tx, organizationId, leaseId, now);
        charged = await isRentCharged(tx, organizationId, was, startDate);
      }

      if (keeps) await keepSignatures(tx, true);
      await tx.lease.updateMany({
        where: { ...where, status: lease.status },
        data: { ...columns, rentSteps: columns.rentSteps ?? Prisma.DbNull },
      });
      if (keeps) await keepSignatures(tx, false);

      if (isActive) {
        if (moved || !isSame(firstRent(lease), firstRent({ ...lease, ...columns })))
          await takeOver(tx, organizationId, { ...lease, startDate }, { moved, now });
        const paid = await fitRent(tx, organizationId, schedule, {
          now,
          change: { was, from: since },
        });
        const early = paid.find(({ dueDate }) => dueDate < startDate);
        if (early)
          throw paidRent(early, 'this lease', `Start on ${formatDate(early.dueDate)} or earlier`);
        if (moved) await moveSetupCharges(tx, organizationId, leaseId, startDate);
        await changeDeposits(tx, organizationId, lease, columns, now);
        if (moved || rent.isTurn)
          await ensureFirstRent(tx, organizationId, leaseId, { charged, now });
        await addRentSince(tx, organizationId, schedule, { was, now });
        await postRent(tx, organizationId, schedule, now);
      }

      // The wording quotes these numbers, so it changes with them.
      if (!keeps) await refreshLeaseTerms(tx, organizationId, leaseId);
      if (hasRecord && !keeps) await askAgain(tx, organizationId, leaseId, now);
      if (!isActive) return;
      const signing = hasRecord && isNow ? [keeps ? 'Signatures kept' : 'To be signed again'] : [];
      await recordLeaseEvents(tx, organizationId, leaseId, [
        { kind: 'NOTE', actorName, message: [...rent.words, ...others, ...signing].join(' · ') },
      ]);
      const owes = await owedToday(tx, organizationId, leaseId, now);
      if (!confirmed && owes !== owed) throw new OwedChanges(owed, owes);
    }, ONE_AT_A_TIME)
    .catch(overlapError)
    .catch((error: unknown) => atWhatMoved(error, terms));
}

export const updateLeaseTerms = (
  organizationId: string,
  leaseId: string,
  terms: TermsUpdate,
  client: PrismaClient = db,
  now = new Date(),
  { from = null, signatures = 'again', actorName, confirmed = true }: TermsOptions = {},
): Promise<void> =>
  change(
    organizationId,
    leaseId,
    terms,
    (lease) => nextRent(lease, terms, from, now),
    client,
    now,
    { signatures, actorName, confirmed },
  );

/** Takes back another rent or due day that was planned for a day which is still to come. */
export const removeRentChange = (
  organizationId: string,
  leaseId: string,
  day: Date,
  actorName: string | null,
  {
    client = db,
    now = new Date(),
    confirmed = true,
  }: { client?: PrismaClient; now?: Date; confirmed?: boolean } = {},
): Promise<void> =>
  change(organizationId, leaseId, {}, (lease) => withoutPlanned(lease, day, now), client, now, {
    signatures: 'keep',
    actorName,
    confirmed,
  });

/** For the rest of a transaction, or until it says otherwise: see the trigger on the lease. */
export async function keepSignatures(tx: Tx, on: boolean): Promise<void> {
  await tx.$executeRaw`SELECT set_config('rocketrental.keep_signatures', ${on ? 'on' : 'off'}, true)`;
}

/** What was sent or signed doesn't count any more, also where nothing it says has changed. */
export async function askAgain(
  tx: Tx,
  organizationId: string,
  leaseId: string,
  now: Date,
): Promise<void> {
  const { count } = await tx.leaseAgreement.updateMany({
    where: { organizationId, leaseId, supersededAt: null },
    data: { supersededAt: now },
  });
  if (count)
    await tx.lease.updateMany({
      where: { id: leaseId, organizationId },
      data: { eSignStatus: 'NOT_SENT', signedAt: null },
    });
}
