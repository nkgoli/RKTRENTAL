'use server';

import { revalidatePath } from 'next/cache';
import { requireManagerWriteRole } from '@/lib/auth/access';
import { saveOwnPhone } from '@/lib/tenant-portal/contact';
import { validPhone } from '@/lib/tenants/validation';

/** Keeps the number tenants can call, or takes it away when nothing was typed. Says what is wrong. */
export async function saveOwnPhoneAction(typed: string): Promise<string | null> {
  const session = await requireManagerWriteRole();
  const phone = String(typed).trim();
  if (phone && (phone.length > 40 || !validPhone(phone))) return 'Enter a valid phone number.';
  await saveOwnPhone(session, phone || null);
  revalidatePath('/', 'layout');
  return null;
}
