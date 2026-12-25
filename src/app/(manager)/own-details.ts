'use server';

import { revalidatePath } from 'next/cache';
import { requireManagerWriteRole } from '@/lib/auth/access';
import {
  detailErrors,
  saveOwnDetails,
  type DetailErrors,
  type OwnDetails,
} from '@/lib/auth/own-details';

/** Keeps what a manager typed about themselves, or says what is wrong with it. */
export async function saveOwnDetailsAction(typed: OwnDetails): Promise<DetailErrors | null> {
  const session = await requireManagerWriteRole();
  const plain = (value: unknown) => String(value).replace(/\s+/g, ' ').trim();
  const details = {
    name: plain(typed.name),
    company: plain(typed.company),
    phone: plain(typed.phone),
  };
  const errors = detailErrors(details);
  if (errors) return errors;
  await saveOwnDetails(session, details);
  revalidatePath('/', 'layout');
  return null;
}
