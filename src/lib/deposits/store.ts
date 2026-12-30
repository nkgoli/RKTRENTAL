import { createHash } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import type { Person } from '@/lib/auth/person';
import type { Company } from '@/lib/company/core';
import { loadCompany } from '@/lib/company/load';
import { db } from '@/lib/db/client';
import { homeName } from '@/lib/homes/plan';
import { placeText } from '@/lib/lease-create/format';
import { endsWithin, goesOn, lastDay, onLease } from '@/lib/leases/current';
import { depositPeriodIn, landlordIn } from '@/lib/leases/landlord';
import {
  isOnLast,
  isOver,
  lastOf,
  leavesOn,
  loadStay,
  stayLease,
  staysIn,
  stayWith,
  type StayLease,
} from '@/lib/leases/tenancy';
import { centsToDecimal, readSteps, startOfUtcDay, toCents, type Cents } from '@/lib/ledger/core';
import { lock, ONE_AT_A_TIME, toLedgerCharge, toLedgerPayment } from '@/lib/ledger/store';
import { removeStored } from '@/lib/storage/remove';
import type { StorageAdapter } from '@/lib/storage/types';
import {
  accountOf,
  DepositError,
  isoDay,
  MOST_DEDUCTIONS,
  partOf,
  type Account,
  type DeductionInput,
  type Extra,
  type Statement,
  type StayLedger,
} from './core';
import { demandOf, dueBy, periodFor, periodOf } from './law';

/**
 * A deposit statement up to the day it is sent. Its draft belongs to the lease that somebody leaves
 * under, and says what the ledger can't know: deductions, interest, and where the letter goes. All the
 * rest is worked out whenever somebody looks.
 */

export type Tx = Prisma.TransactionClient;
type Client = PrismaClient | Tx;
type Options = { client?: PrismaClient; now?: Date };

export const GONE = 'This is gone. Reload the page.';
export const SENT = 'This statement was sent. Reopen it first.';
export const ON_STATEMENT = 'This is on the deposit statement. Reopen it to change this.';
const DAY_MS = 86_400_000;

// ------------------------------------------------------------------------------------------- read

const withLedger = {
  ...stayLease,
  rentDueDay: true,
  rentSteps: true,
  prorateLastMonth: true,
  deposit: true,
  charges: true,
  payments: true,
  unit: {
    select: {
      number: true,
      isImplicit: true,
      property: {
        select: { name: true, street: true, city: true, state: true, postalCode: true },
      },
    },
  },
  tenants: {
    select: { ...onLease.select, tenant: { select: { name: true } } },
    orderBy: [{ isPrimary: 'desc' }, { tenant: { name: 'asc' } }],
  },
} as const satisfies Prisma.LeaseSelect;
type LeaseRow = Prisma.LeaseGetPayload<{ select: typeof withLedger }>;

const withDeductions = {
  deductions: {
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    include: {
      room: { select: { id: true, name: true } },
      files: {
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { id: true, name: true, mimeType: true, storageKey: true },
      },
    },
  },
} as const satisfies Prisma.DepositReturnInclude;
type ReturnRow = Prisma.DepositReturnGetPayload<{ include: typeof withDeductions }>;

/** The money held for somebody's stay, or for what follows a deposit that was settled before. */
export type Deposit = {
  /** The oldest first. */
  leases: LeaseRow[];
  /** The one they leave under. */
  last: LeaseRow;
  over: boolean;
  /** The day they left, or plan to. */
  day: Date | null;
  /** Its draft, or what was sent. There is none before somebody has something to say. */
  row: ReturnRow | null;
  /** How the money stands today. For what was sent, its statement says so. */
  account: Account;
  extra: Extra;
};

const cents = (amount: { toString(): string } | null | undefined): Cents =>
  amount == null ? 0 : toCents(amount);

export const ledgerOf = (lease: LeaseRow): StayLedger => ({
  ...lease,
  steps: readSteps(lease.rentSteps),
  charges: lease.charges.map(toLedgerCharge),
  payments: lease.payments.map(toLedgerPayment),
});

/** The deposits that some leases belong to, by the id of the lease. */
export async function readDeposits(
  client: Client,
  organizationId: string,
  leaseIds: readonly string[],
  now: Date,
): Promise<Map<string, Deposit>> {
  const all = await client.lease.findMany({
    where: {
      organizationId,
      unit: { leases: { some: { organizationId, id: { in: [...leaseIds] } } } },
    },
    select: { ...stayLease, depositReturn: { select: { sentAt: true } } },
  });
  const homes = Map.groupBy(all, ({ unitId }) => unitId);
  const sent = new Set(all.flatMap(({ id, depositReturn }) => (depositReturn?.sentAt ? id : [])));
  const parts = new Map<string, StayLease[]>();
  for (const { id, unitId } of all) {
    if (!leaseIds.includes(id)) continue;
    const part = partOf(stayWith(homes.get(unitId)!, id), sent, id);
    if (part.length) parts.set(id, part);
  }
  if (!parts.size) return new Map();
  const ids = [...new Set([...parts.values()].flatMap((part) => part.map(({ id }) => id)))];
  const [leases, returns] = await Promise.all([
    client.lease.findMany({ where: { organizationId, id: { in: ids } }, select: withLedger }),
    client.depositReturn.findMany({
      where: { organizationId, leaseId: { in: ids } },
      include: withDeductions,
    }),
  ]);
  const leaseWith = new Map(leases.map((lease) => [lease.id, lease]));
  const returnOf = new Map(returns.map((row) => [row.leaseId, row]));
  return new Map(
    [...parts].map(([leaseId, part]) => {
      const own = part.map(({ id }) => leaseWith.get(id)!);
      const rows = own.flatMap(({ id }) => returnOf.get(id) ?? []);
      const row = rows.find(({ sentAt }) => sentAt) ?? rows.at(-1) ?? null;
      const extra: Extra = {
        heldCents: row?.held
          ? toCents(row.held)
          : cents(own.findLast(({ deposit }) => cents(deposit) > 0)?.deposit),
        interestCents: cents(row?.interest),
        deductions: (row?.deductions ?? []).map(({ amount }) => ({ cents: toCents(amount) })),
      };
      const deposit: Deposit = {
        leases: own,
        last: row?.sentAt ? own.at(-1)! : lastOf(own, now)!,
        over: isOver(own),
        day: leavesOn(own, now),
        row,
        account: accountOf(own.map(ledgerOf), extra, now),
        extra,
      };
      return [leaseId, deposit];
    }),
  );
}

const caseOf = ({ last, account }: Deposit) => ({
  claims: account.owing > 0,
  monthly: last.term === 'MONTHLY' || (goesOn(last) && lastDay(last) > last.endDate),
});

/** By when it has to be back, as far as their lease or the state's law says. */
export function usualDeadline(deposit: Deposit, within: string | null): Date | null {
  const period = periodOf(within, deposit.last.unit.property.state);
  return deposit.day && period ? dueBy(period, deposit.day, caseOf(deposit)) : null;
}

/** By when it has to be back: as the landlord says, or else as their lease or the law does. */
export function deadlineOf(deposit: Deposit, within: string | null): Date | null {
  const { day, row } = deposit;
  // One from before they turned out to stay longer means nothing any more.
  if (day && row?.dueOn && row.dueOn >= day) return row.dueOn;
  return usualDeadline(deposit, within);
}

/** "30 days" */
export function timeFor(deposit: Deposit, within: string | null): string | null {
  const period = periodOf(within, deposit.last.unit.property.state);
  return period && periodFor(period, caseOf(deposit));
}

/** What a lease says about the letter: how long it gives, and who writes it. */
const wordsOf = (termsSnapshot: unknown) => ({
  within: depositPeriodIn(termsSnapshot),
  landlord: landlordIn(termsSnapshot),
});

/**
 * Where the landlord is reached. The company says so where it is the landlord, whatever a lease said once.
 * For a lease that names no address, it is the one of the letter before.
 */
async function replyAddress(
  client: Client,
  organizationId: string,
  landlord: { name: string; address: string },
  company: Pick<Company, 'name' | 'address'>,
): Promise<string | null> {
  const isCompany = !landlord.name || landlord.name === company.name;
  const known = (isCompany && company.address) || landlord.address;
  if (known) return known;
  const before = await client.depositReturn.findFirst({
    where: { organizationId, replyTo: { not: null } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { replyTo: true },
  });
  return before?.replyTo ?? company.address;
}

export type ReadStatement = {
  deposit: Deposit;
  /** As it would be sent now. */
  statement: Statement;
  within: string | null;
  /** Stands for everything somebody saw of it: whatever changes, this does too. */
  seen: string;
};

/** The statement of one deposit as it stands. Null for a lease that nobody lived under. */
export async function readStatement(
  client: Client,
  organizationId: string,
  leaseId: string,
  now: Date,
): Promise<ReadStatement | null> {
  const deposit = (await readDeposits(client, organizationId, [leaseId], now)).get(leaseId);
  if (!deposit) return null;
  const { leases, last, row, day } = deposit;
  const { held, unpaid, inHand, owing, back, short, kept } = deposit.account;
  const [{ termsSnapshot }, company] = await Promise.all([
    client.lease.findUniqueOrThrow({ where: { id: last.id }, select: { termsSnapshot: true } }),
    loadCompany(organizationId, client),
  ]);
  const { within, landlord } = wordsOf(termsSnapshot);
  // Whatever a draft doesn't say yet, it will once there is one.
  const moved = row !== null && row.leaseId === last.id;
  const statement: Statement = {
    version: 1,
    home: homeName(last.unit),
    address: placeText(last.unit),
    tenants: last.tenants.map(({ tenant }) => tenant.name),
    landlord: landlord.name || company.name,
    replyTo: moved ? row.replyTo : await replyAddress(client, organizationId, landlord, company),
    note: row?.note ?? null,
    sendTo: row?.sendTo ?? null,
    from: isoDay(leases[0].startDate),
    until: isoDay(day ?? now),
    ...{ held, unpaid, inHand, owing, back, short, kept },
    deductions: (row?.deductions ?? []).map(({ id, what, amount, room }) => ({
      id,
      what,
      cents: toCents(amount),
      room: room?.name ?? null,
    })),
    paid: null,
  };
  const files = row?.deductions.flatMap((one) => one.files.map(({ id }) => id)) ?? [];
  const seen = createHash('sha256')
    .update(JSON.stringify([statement, files, company]))
    .digest('hex');
  return { deposit, statement, within: moved ? row.within : within, seen };
}

/** Why it can't be sent, or null. */
export function sendProblem({ deposit, statement }: ReadStatement): string | null {
  const { over, account, last } = deposit;
  if (!over) return 'They haven’t moved out yet.';
  if (account.coming) return 'A payment is still on its way.';
  if (!account.owing && account.held.every((line) => !line.cents))
    return 'There is nothing to settle.';
  // Florida's law gives them this address to object to.
  const { words } = demandOf(last.unit.property.state);
  if (words?.({ claim: '', address: '%' }).includes('%') && statement.kept && !statement.replyTo)
    return 'Add your address first.';
  return null;
}

// ------------------------------------------------------------------------------------------ write

/** The draft of the lease they leave under, made or moved there. Held until the transaction is done. */
async function holdDraft(
  tx: Tx,
  organizationId: string,
  leaseId: string,
  now: Date,
): Promise<{ id: string; part: StayLease[] }> {
  const stay = await loadStay(tx, organizationId, leaseId);
  if (!stay.length) throw new DepositError(GONE);
  await lock(tx, `deposit:${stay[0].id}`);
  const returns = await tx.depositReturn.findMany({
    where: { organizationId, leaseId: { in: stay.map(({ id }) => id) } },
    select: { id: true, leaseId: true, sentAt: true },
  });
  const sent = new Set(returns.flatMap((one) => (one.sentAt ? one.leaseId : [])));
  const part = partOf(stay, sent, leaseId);
  const last = lastOf(part, now)!;
  if (part.some(({ id }) => sent.has(id))) throw new DepositError(SENT);
  const found = part.flatMap(({ id }) => returns.find((one) => one.leaseId === id) ?? []).at(-1);
  if (found) await tx.$queryRaw`SELECT 1 FROM "DepositReturn" WHERE "id" = ${found.id} FOR UPDATE`;
  if (found?.leaseId === last.id) return { id: found.id, part };
  const { termsSnapshot } = await tx.lease.findUniqueOrThrow({
    where: { id: last.id },
    select: { termsSnapshot: true },
  });
  const { within, landlord } = wordsOf(termsSnapshot);
  const data = {
    leaseId: last.id,
    within,
    replyTo: await replyAddress(
      tx,
      organizationId,
      landlord,
      await loadCompany(organizationId, tx),
    ),
  };
  const { id } = found
    ? await tx.depositReturn.update({ where: { id: found.id }, data })
    : await tx.depositReturn.create({ data: { ...data, organizationId, createdAt: now } });
  return { id, part };
}

/** Tenants can say where it should go once their last day is near. */
export const mayTell = (part: readonly StayLease[], tenantId: string, now: Date): boolean => {
  const last = lastOf(part, now);
  return (
    isOnLast(part, tenantId, now) &&
    Boolean(isOver(part) || last?.moveOutDate || (last && endsWithin(last, 30, now)))
  );
};

/** Opens a statement that wasn't sent yet, for somebody who may write to it. */
export async function openDraft(tx: Tx, person: Person, leaseId: string, now: Date) {
  const draft = await holdDraft(tx, person.organizationId, leaseId, now);
  if (person.side === 'TENANT' && !mayTell(draft.part, person.id, now))
    throw new DepositError(GONE);
  return draft;
}

const landlordOnly = ({ side }: Person) => {
  if (side !== 'LANDLORD') throw new DepositError(GONE);
};

const change = <T>(
  person: Person,
  leaseId: string,
  { client = db, now = new Date() }: Options,
  run: (tx: Tx, draft: { id: string; part: StayLease[] }) => Promise<T>,
): Promise<T> =>
  client.$transaction(
    async (tx) => run(tx, await openDraft(tx, person, leaseId, now)),
    ONE_AT_A_TIME,
  );

/** Adds something that is taken off the deposit, or puts it right. */
export async function saveDeduction(
  person: Person,
  leaseId: string,
  deductionId: string | null,
  { what, cents: amount, roomId }: DeductionInput,
  options: Options = {},
): Promise<string> {
  landlordOnly(person);
  const { organizationId } = person;
  return change(person, leaseId, options, async (tx, { id: returnId, part }) => {
    if (roomId) {
      const theirs = { at: 'MOVE_OUT', leaseId: { in: part.map(({ id }) => id) } } as const;
      const room = { id: roomId, organizationId, report: theirs };
      if (!(await tx.conditionRoom.count({ where: room })))
        throw new DepositError('This room is gone. Reload the page.');
    }
    const data = { what, amount: centsToDecimal(amount), roomId };
    if (deductionId) {
      const { count } = await tx.depositDeduction.updateMany({
        where: { id: deductionId, returnId },
        data,
      });
      if (!count) throw new DepositError(GONE);
      return deductionId;
    }
    if ((await tx.depositDeduction.count({ where: { returnId } })) >= MOST_DEDUCTIONS)
      throw new DepositError('That’s the most there can be.');
    const { id } = await tx.depositDeduction.create({
      data: { ...data, organizationId, returnId, createdAt: options.now ?? new Date() },
    });
    return id;
  });
}

export async function removeDeduction(
  person: Person,
  deductionId: string,
  { storage, ...options }: Options & { storage?: Pick<StorageAdapter, 'delete'> } = {},
): Promise<void> {
  landlordOnly(person);
  const { client = db } = options;
  const { organizationId } = person;
  const found = await client.depositDeduction.findFirst({
    where: { id: deductionId, organizationId },
    select: { depositReturn: { select: { leaseId: true } } },
  });
  if (!found) throw new DepositError(GONE);
  const stored = await change(person, found.depositReturn.leaseId, options, async (tx) => {
    const files = await tx.document.findMany({
      where: { organizationId, depositDeductionId: deductionId },
      select: { storageKey: true },
    });
    const { count } = await tx.depositDeduction.deleteMany({
      where: { id: deductionId, organizationId },
    });
    if (!count) throw new DepositError(GONE);
    return files.map(({ storageKey }) => storageKey);
  });
  await removeStored(stored, storage && ((key) => storage.delete(key)));
}

type Said = {
  /** The deposit, where the ledger knows of none. */
  heldCents?: Cents;
  interestCents?: Cents;
  replyTo?: string | null;
  note?: string | null;
  /** By when it has to be back. Null to go by their lease and the law. */
  dueOn?: Date | null;
};

/** What the landlord says about it besides deductions. */
export async function changeDraft(
  person: Person,
  leaseId: string,
  { heldCents, interestCents, replyTo, note, dueOn }: Said,
  options: Options = {},
): Promise<void> {
  landlordOnly(person);
  const { now = new Date() } = options;
  await change(person, leaseId, options, async (tx, { id, part }) => {
    const left = leavesOn(part, now);
    if (dueOn && !left) throw new DepositError('They haven’t moved out yet.');
    if (dueOn && left && dueOn < left) throw new DepositError('This is before they moved out.');
    await tx.depositReturn.update({
      where: { id },
      data: {
        ...(heldCents !== undefined && { held: centsToDecimal(heldCents) }),
        ...(interestCents !== undefined && {
          interest: interestCents ? centsToDecimal(interestCents) : null,
        }),
        ...(replyTo !== undefined && { replyTo }),
        ...(note !== undefined && { note }),
        // The team hears of another day as well.
        ...(dueOn !== undefined && { dueOn, remindedAt: null }),
      },
    });
  });
}

/** Where the tenants want it. Both sides can write that down, and it says who did. */
export async function sayWhere(
  person: Person,
  leaseId: string,
  address: string | null,
  options: Options = {},
): Promise<void> {
  const { now = new Date() } = options;
  await change(person, leaseId, options, (tx, { id }) =>
    tx.depositReturn.update({
      where: { id },
      data: {
        sendTo: address,
        sendToBy: address && person.name,
        sendToOn: address ? now : null,
      },
    }),
  );
}

// ---------------------------------------------------------------------------- when somebody leaves

/** After that, nobody is told any more that a deposit is waiting. */
const LEFT_LATELY = 60;

/**
 * A deposit waits to go back once nobody is left on the leases it was for: with the end of the last
 * one, or as soon as a renewal that they never moved into is called off.
 */
export async function beginReturns(
  tx: Tx,
  organizationId: string,
  unitId: string,
  /** The lease that ends right now. */
  leaseId: string,
  now: Date,
): Promise<void> {
  const leases = await tx.lease.findMany({
    where: { organizationId, unitId },
    select: {
      ...stayLease,
      deposit: true,
      depositReturn: { select: { id: true } },
      _count: { select: { charges: { where: { kind: 'DEPOSIT', amount: { gt: 0 } } } } },
    },
  });
  const since = startOfUtcDay(now).getTime() - LEFT_LATELY * DAY_MS;
  for (const stay of staysIn(leases)) {
    const last = stay.at(-1)!;
    const lately = stay.some(({ id }) => id === leaseId) || lastDay(last).getTime() >= since;
    const held = stay.some(({ deposit, _count }) => cents(deposit) > 0 || _count.charges > 0);
    if (isOver(stay) && !last.depositReturn && lately && held)
      await holdDraft(tx, organizationId, last.id, now);
  }
}

/**
 * Whether a deposit statement counts with something that was entered at that time. It says how the
 * ledger stood, so nothing before it changes any more.
 */
export async function isOnStatement(
  client: Client,
  organizationId: string,
  leaseId: string,
  enteredAt: Date,
): Promise<boolean> {
  const stay = await loadStay(client, organizationId, leaseId);
  const sent = await client.depositReturn.findMany({
    where: { organizationId, leaseId: { in: stay.map(({ id }) => id) }, sentAt: { not: null } },
    select: { leaseId: true, sentAt: true },
  });
  const last = partOf(stay, new Set(sent.map((one) => one.leaseId)), leaseId).at(-1);
  const own = sent.find((one) => one.leaseId === last?.id);
  return Boolean(own && enteredAt <= own.sentAt!);
}
