'use server';

import { revalidatePath } from 'next/cache';
import { requireRole } from '@/lib/auth/access';
import { setEmailNotices } from '@/lib/notifications/preference';

/** Whether whoever is signed in gets the emails that go out by themselves. */
export async function setEmailNoticesAction(on: boolean): Promise<void> {
  const session = await requireRole('MANAGER', 'HELPER', 'TENANT');
  await setEmailNotices(session, on === true);
  revalidatePath('/', 'layout');
}
