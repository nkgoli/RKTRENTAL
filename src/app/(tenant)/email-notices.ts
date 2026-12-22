'use server';

import { revalidatePath } from 'next/cache';
import { requireTenantRole } from '@/lib/auth/access';
import { setEmailNotices } from '@/lib/notifications/preference';

/** Whether the tenant who is signed in gets emails about their rent, repairs and lease. */
export async function setEmailNoticesAction(on: boolean): Promise<void> {
  const session = await requireTenantRole();
  await setEmailNotices(session, on === true);
  revalidatePath('/', 'layout');
}
