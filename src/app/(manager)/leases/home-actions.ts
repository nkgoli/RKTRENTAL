'use server';

import { requireArea } from '@/lib/auth/access';
import { may } from '@/lib/auth/areas';
import { leaseProblems } from '@/lib/leases/error';
import { changeHome, homesToChoose, OwedElsewhere, type HomeChoices } from '@/lib/leases/home';
import { readFollows } from '@/lib/leases/people-fields';
import type { Saved } from './saved';

/** Where else a lease can go, and what that takes. Null for one that isn't there any more. */
export async function homesToChooseAction(leaseId: string): Promise<HomeChoices | null> {
  const session = await requireArea('LEASING');
  return homesToChoose(session.organizationId, String(leaseId));
}

/** Saved, these would owe another amount today. Null for whoever doesn't see what is paid. */
export type OwedByName = { owed: { name: string; before: number; after: number }[] | null };

/** Brings a lease to another home, or two leases to each other's. */
export async function changeHomeAction(
  leaseId: string,
  data: FormData,
): Promise<Saved | OwedByName> {
  const session = await requireArea('LEASING');
  const [unitId, swap] = ['home', 'swap'].map((name) => String(data.get(name) ?? ''));
  if (!unitId) return { problems: { home: 'Choose a home.' } };
  try {
    await changeHome(session.organizationId, String(leaseId), unitId, {
      signatures: readFollows(data).signatures,
      swap: swap || null,
      listed: data.get('listed') === 'on',
      confirmed: data.get('confirmed') === 'yes',
      actorName: session.name,
    });
    return { saved: true };
  } catch (error) {
    if (!(error instanceof OwedElsewhere)) return leaseProblems(error);
    return { owed: may(session, 'MONEY') ? error.owed : null };
  }
}
