'use server';

import { redirect } from 'next/navigation';
import { authenticateCredentials } from '@/lib/auth/credentials';
import { safeRedirectTarget } from '@/lib/auth/policy';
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
  const identity = await authenticateCredentials(email, password);
  if (!identity) return { email, message: INVALID_CREDENTIALS, attempt };

  await startSession(identity);
  redirect(safeRedirectTarget(next, identity.role));
}
