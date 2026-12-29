'use server';

import { redirect } from 'next/navigation';
import { accountsFor } from '@/lib/auth/choose';
import { authenticateCredentials } from '@/lib/auth/credentials';
import { joinAccounts } from '@/lib/auth/logins';
import { choosePath, safeRedirectTarget } from '@/lib/auth/policy';
import { INVALID_CREDENTIALS, validateSignIn, type SignInState } from '@/lib/auth/sign-in';
import { startSession } from '@/lib/auth/server-session';

export async function signInAction(
  previousState: SignInState,
  formData: FormData,
): Promise<SignInState> {
  const email = String(formData.get('email') ?? '').trim();
  const password = String(formData.get('password') ?? '');
  const next = String(formData.get('next') ?? '');
  const errors = validateSignIn(email, password);
  const attempt = previousState.attempt + 1;
  if (Object.keys(errors).length) return { email: email.slice(0, 254), errors, attempt };
  const accounts = await authenticateCredentials(email, password);
  if (!accounts.length) return { email, message: INVALID_CREDENTIALS, attempt };
  await joinAccounts(accounts);

  const meant = accounts.length > 1 ? await accountsFor(accounts, next) : accounts;
  const [account] = meant.length ? meant : accounts;
  await startSession(account);
  redirect(meant.length === 1 ? safeRedirectTarget(next, account.role) : choosePath(next));
}
