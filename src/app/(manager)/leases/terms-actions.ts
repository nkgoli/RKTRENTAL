'use server';

import { requireArea } from '@/lib/auth/access';
import { may } from '@/lib/auth/areas';
import { parseLeaseDate } from '@/lib/leases/core';
import { leaseProblems } from '@/lib/leases/error';
import { parseTermsChange } from '@/lib/leases/term-fields';
import { OwedChanges, removeRentChange, updateLeaseTerms } from '@/lib/leases/terms';
import { change, type Saved } from './saved';

/** Saved, another amount would be owed today. Null for whoever doesn't see what is paid. */
export type Owed = { owed: { before: number; after: number } | null };

/** Changes whatever a lease says, also while it runs. Only what is named changes. */
export async function changeTermsAction(leaseId: string, data: FormData): Promise<Saved | Owed> {
  const session = await requireArea('LEASING');
  const read = parseTermsChange(data, new Date());
  if (!read.ok) return { problems: read.problems };
  const { terms, ...options } = read.data;
  try {
    await updateLeaseTerms(session.organizationId, String(leaseId), terms, undefined, undefined, {
      ...options,
      actorName: session.name,
    });
    return { saved: true };
  } catch (error) {
    if (!(error instanceof OwedChanges)) return leaseProblems(error);
    const { before, after } = error;
    return { owed: may(session, 'MONEY') ? { before, after } : null };
  }
}

/** Takes back another rent or due day before it begins. */
export async function removeRentChangeAction(leaseId: string, from: string): Promise<Saved> {
  const session = await requireArea('LEASING');
  const day = parseLeaseDate(String(from));
  if (!day) return { problems: {}, message: 'This change is not planned any more.' };
  return change(() => removeRentChange(session.organizationId, String(leaseId), day, session.name));
}
