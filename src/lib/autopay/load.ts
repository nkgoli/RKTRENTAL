import type { PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { firstName } from '@/lib/homes/look';
import { rentOn, toCents, type Cents } from '@/lib/ledger/core';
import { providerOf, works } from '@/lib/payments/provider';
import type { PaymentsProvider } from '@/lib/providers/types';
import { DAYS_BEFORE, daysAfter, nextTurn, planAutopay, takenOn, type AutopayTurn } from './plan';
import {
  leaseAutopays,
  methodOf,
  rentedHomes,
  workingTurns,
  type AutopayMethod,
  type RentedHome,
} from './store';

/** What a tenant sees of autopay, for each home they rent. */

export type NextPayment = { on: Date; dueDate: Date; cents: Cents };
/** One of theirs, or of somebody they live with. */
export type PlannedPayment = NextPayment & {
  leaseId: string;
  /** The first name of whoever pays; null for themselves. */
  who: string | null;
};
/** The first payment by a choice of theirs. What a part of the rent comes to is worked out from it. */
export type FirstPayment = NextPayment & {
  daysBefore: number;
  /** What is open of that rent, all that it was, and what it is for a whole month. */
  openCents: Cents;
  rentCents: Cents;
  monthlyCents: Cents;
};

export type AutopayHome = RentedHome & {
  /** Null while it is off. */
  on: {
    daysBefore: number;
    shareCents: Cents | null;
    upToCents: Cents;
    method: AutopayMethod;
    next: NextPayment | null;
    /** What the next payment would be if they agreed to it: the rent has gone up. */
    wantedCents: Cents | null;
    /** The due days of rent it couldn't get. */
    failed: Date[];
    /**
     * Nobody takes payments any more, or not for this lease, or the method doesn't work: until that
     * changes, it takes nothing.
     */
    paused: boolean;
  } | null;
  /** What roommates pay by autopay: their parts of a month's rent, or all that is left of it. */
  others: { cents: Cents; all: boolean };
  /** For all of the rent, by how early it is taken. Empty when no more rent is to come. */
  first: FirstPayment[];
  /** What is going to be paid for it, by everybody, the next rent first. */
  planned: PlannedPayment[];
};

/** Far enough for the next rent of every lease that has begun. */
const AHEAD_DAYS = 62;
/** A payment that failed longer ago is not what they are asked about now. */
const FAILED_DAYS = 45;
const NEW = 'new';

const byDueDate = (a: NextPayment, b: NextPayment) =>
  a.dueDate.getTime() - b.dueDate.getTime() || a.on.getTime() - b.on.getTime();

export async function loadAutopay(
  organizationId: string,
  tenantId: string,
  now: Date,
  { client = db, provider: given }: { client?: PrismaClient; provider?: PaymentsProvider } = {},
): Promise<AutopayHome[]> {
  const homes = await rentedHomes(client, organizationId, tenantId, now);
  if (!homes.length) return [];
  const starts = homes.map(({ startsOn }) => startsOn.getTime());
  const until = daysAfter(new Date(Math.max(now.getTime(), ...starts)), AHEAD_DAYS);
  const [autopays, leases, provider] = await Promise.all([
    client.autopay.findMany({
      where: {
        organizationId,
        unitId: { in: homes.map(({ unitId }) => unitId) },
        stoppedAt: null,
      },
      include: {
        tenant: { select: { name: true } },
        paymentMethod: true,
        runs: {
          where: {
            dueDate: { gte: daysAfter(now, -FAILED_DAYS) },
            OR: [{ status: 'MISSED' }, { payment: { status: 'FAILED' } }],
          },
          select: { dueDate: true },
          orderBy: { dueDate: 'asc' },
        },
      },
    }),
    leaseAutopays(client, organizationId, {
      now,
      until,
      leaseIds: homes.flatMap(({ leaseIds }) => leaseIds),
    }),
    providerOf(organizationId, { client, provider: given }),
  ]);
  const payment = (turn: AutopayTurn): NextPayment => ({
    on: takenOn(turn, now),
    dueDate: turn.dueDate,
    cents: turn.cents,
  });
  return homes.map((home): AutopayHome => {
    const own = leases.filter(({ leaseId }) => home.leaseIds.includes(leaseId));
    const turns = own.flatMap((lease) => workingTurns(lease, provider));
    const here = autopays.filter(({ unitId }) => unitId === home.unitId);
    const autopay = here.find((one) => one.tenantId === tenantId);
    const others = here.filter((one) => one !== autopay);
    const next = nextTurn(turns.filter(({ autopayId }) => autopayId === autopay?.id));
    const first = DAYS_BEFORE.flatMap((daysBefore): FirstPayment[] => {
      const all = own.flatMap(({ rules, ...ledger }) => {
        const mine = rules.find(({ id }) => id === autopay?.id);
        const rule = {
          ...(mine ?? { id: NEW, tenantId, since: now, done: new Set<number>() }),
          daysBefore,
          shareCents: null,
          upToCents: Infinity,
        };
        return planAutopay(ledger, [...rules.filter((one) => one !== mine), rule], { now, until })
          .filter((turn) => turn.autopayId === rule.id && turn.openCents > 0)
          .map((turn) => ({ turn, monthlyCents: rentOn(ledger.terms, turn.dueDate) }));
      });
      return all
        .sort((a, b) => byDueDate(a.turn, b.turn))
        .slice(0, 1)
        .map(({ turn, monthlyCents }) => {
          const { openCents, rentCents } = turn;
          return { daysBefore, ...payment(turn), openCents, rentCents, monthlyCents };
        });
    });
    return {
      ...home,
      on: autopay
        ? {
            daysBefore: autopay.daysBefore,
            shareCents: autopay.share && toCents(autopay.share),
            upToCents: toCents(autopay.upTo),
            method: methodOf(autopay.paymentMethod),
            next: next && payment(next),
            wantedCents: next && next.wantedCents > next.cents ? next.wantedCents : null,
            failed: autopay.runs.map(({ dueDate }) => dueDate),
            paused: home.onlineOff || !works(autopay.paymentMethod, provider),
          }
        : null,
      others: {
        cents: others.reduce((sum, { share }) => sum + (share ? toCents(share) : 0), 0),
        all: others.some(({ share }) => !share),
      },
      // It can't be turned on while nobody takes payments.
      first: provider && !home.onlineOff ? first : [],
      planned: turns
        .filter(({ cents }) => cents > 0)
        .map((turn) => ({
          ...payment(turn),
          leaseId: turn.leaseId,
          who:
            turn.tenantId === tenantId
              ? null
              : firstName(autopays.find(({ id }) => id === turn.autopayId)?.tenant.name ?? ''),
        }))
        .sort((a, b) => byDueDate(a, b) || Number(a.who !== null) - Number(b.who !== null)),
    };
  });
}
