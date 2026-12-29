import { cache } from 'react';
import type { PrismaClient } from '@prisma/client';
import { areasOf, may, type Area } from '@/lib/auth/areas';
import type { AuthSession } from '@/lib/auth/session';
import { db } from '@/lib/db/client';
import { loadHomes } from '@/lib/homes/load';
import { allHomes } from '@/lib/homes/look';
import type { Homes } from '@/lib/homes/types';
import { loadWaiting } from '@/lib/messages/load';
import { emailTrouble } from '@/lib/notifications/history';
import { onlineStep } from '@/lib/payments/accounts';
import { dayIn } from '@/lib/reader-day';
import { tasksOf, waitingIn, type Today } from './tasks';

type Viewer = Pick<AuthSession, 'organizationId' | 'subjectId' | 'role' | 'areas' | 'zone'>;

/** Leases that were sent out and wait for the signature of whoever is looking. */
async function leasesToSign(
  { organizationId, subjectId, zone }: Viewer,
  client: PrismaClient,
): Promise<Today['toSign']> {
  const waiting = await client.leaseAgreementParty.findMany({
    where: {
      organizationId,
      userId: subjectId,
      signedAt: null,
      agreement: { supersededAt: null, signedAt: null, lease: { status: 'ACTIVE' } },
    },
    select: {
      agreement: {
        select: {
          createdAt: true,
          lease: {
            select: {
              id: true,
              unitId: true,
              tenants: {
                select: { tenant: { select: { name: true } } },
                orderBy: { isPrimary: 'desc' },
                take: 1,
              },
            },
          },
        },
      },
    },
    orderBy: { agreement: { createdAt: 'asc' } },
  });
  return waiting.map(({ agreement: { createdAt, lease } }) => ({
    lease: lease.id,
    home: lease.unitId,
    who: lease.tenants[0]?.tenant.name ?? '',
    sent: dayIn(zone, createdAt),
  }));
}

/** Whether no lease has ever begun. Most landlords have one in their homes, and need no asking. */
async function nothingRented(organizationId: string, homes: Homes, client: PrismaClient) {
  if (allHomes(homes).some(({ lease, starts }) => lease || starts)) return false;
  const lease = await client.lease.findFirst({
    where: { organizationId, status: { not: 'DRAFT' } },
    select: { id: true },
  });
  return !lease;
}

/** Every home, and what waits for the one who is looking. */
export async function readToday(
  viewer: Viewer,
  now = new Date(),
  client: PrismaClient = db,
): Promise<Today> {
  const { organizationId, role, zone } = viewer;
  // What the company is still to set up is for whoever runs it.
  const runsIt = role === 'MANAGER';
  const [homes, toSign, messages, trouble, online] = await Promise.all([
    loadHomes(viewer, now, { client }),
    leasesToSign(viewer, client),
    may(viewer, 'LEASING')
      ? loadWaiting({ organizationId, id: viewer.subjectId }, { client, now, zone })
      : [],
    runsIt ? emailTrouble(viewer) : null,
    runsIt ? onlineStep(organizationId, { client }) : null,
  ]);
  const starting = runsIt && (await nothingRented(organizationId, homes, client));
  const who = { role, areas: areasOf(viewer) };
  return { who, homes, toSign, messages, trouble, starting, online };
}

const KEEP_MS = 20_000;
type Kept = Map<string, { at: number; count: Promise<number> }>;
/** One for the whole server: Next.js gives actions and pages a copy of this file each. */
const global = globalThis as unknown as { waitingKept?: Kept };
const kept = (global.waitingKept ??= new Map());

/** Whose Today it is, and where. Somebody who may do something else from now on has another one. */
const asked = ({ organizationId, subjectId, role, areas, zone }: Viewer) =>
  [organizationId, subjectId, role, areasOf({ role, areas }).join(), zone] as const;

/** What waits for somebody on the team, once for each time it is asked for. */
const load = cache((...whose: ReturnType<typeof asked>) => {
  const [organizationId, subjectId, role, areas, zone] = whose;
  const viewer = { organizationId, subjectId, role, areas: areas.split(',') as Area[], zone };
  const today = readToday(viewer);
  const count = today.then((loaded) => waitingIn(tasksOf(loaded).now));
  const key = whose.join('/');
  const mine = { at: Date.now(), count };
  for (const [old, { at }] of kept) if (at < mine.at - KEEP_MS) kept.delete(old);
  kept.set(key, mine);
  count.catch(() => {
    if (kept.get(key) === mine) kept.delete(key);
  });
  return { today, count };
});

export const loadToday = (viewer: Viewer): Promise<Today> => load(...asked(viewer)).today;

/**
 * How much waits, for the frame around every page. It comes from the same homes as Today, so that
 * both say the same, and is kept for a moment: most pages don't need the homes for anything else.
 */
export async function waitingFor(viewer: Viewer): Promise<number> {
  const known = kept.get(asked(viewer).join('/'));
  if (known && known.at > Date.now() - KEEP_MS) return known.count;
  return load(...asked(viewer)).count;
}
