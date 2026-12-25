'use server';

import { revalidatePath } from 'next/cache';
import { requireManagerRole } from '@/lib/auth/access';
import { setLateFees } from '@/lib/ledger/automatic-fees';

/** Turns automatic late fees on or off for every lease. The hourly round adds them. */
export async function setLateFeesAction(on: boolean): Promise<{ problem?: string }> {
  const { organizationId } = await requireManagerRole();
  if (typeof on !== 'boolean') return { problem: 'That was not saved. Try again.' };
  await setLateFees(organizationId, on);
  revalidatePath('/payments/settings');
  return {};
}
