'use server';

import { redirect } from 'next/navigation';
import { accountsOf } from '@/lib/auth/logins';
import { choosePath, isClosedTo, roleHome, safeRedirectTarget } from '@/lib/auth/policy';
import { getSession, startSession } from '@/lib/auth/server-session';

/** Goes on with another account of whoever is signed in. */
export async function openAccountAction(formData: FormData): Promise<void> {
  const next = String(formData.get('next') ?? '');
  const session = await getSession();
  if (!session) redirect('/sign-in');
  const id = formData.get('account');
  const account = (await accountsOf(session)).find(({ subjectId }) => subjectId === id);
  if (!account) redirect(choosePath(next));
  await startSession(account, { until: session.expiresAt });
  const page = safeRedirectTarget(next, account.role);
  // The frame would only ask again which account to open.
  redirect(isClosedTo(account, page) ? `${roleHome(account.role)}?notice=role` : page);
}
