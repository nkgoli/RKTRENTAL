'use server';

import { redirect } from 'next/navigation';
import { acceptInvite, landingPage, WrongPasswordError } from '@/lib/auth/accounts';
import { passwordProblem } from '@/lib/auth/recovery-fields';
import { startSession } from '@/lib/auth/server-session';
import { ENTER_PASSWORD } from '@/lib/auth/sign-in';

export type WelcomeState = {
  attempt: number;
  /** What is wrong with the password. */
  password?: string;
  /** Why the link cannot be used. */
  error?: string;
  /** Another link would help. */
  stale?: boolean;
};

export async function chooseFirstPasswordAction(
  previous: WelcomeState,
  formData: FormData,
): Promise<WelcomeState> {
  const attempt = previous.attempt + 1;
  const password = String(formData.get('password') ?? '');
  // Whoever has a password for another landlord's account doesn't choose one.
  const problem = formData.get('known') ? !password && ENTER_PASSWORD : passwordProblem(password);
  if (problem) return { attempt, password: problem };
  let next: string;
  try {
    const identity = await acceptInvite(String(formData.get('token') ?? ''), password);
    if (!identity) return { attempt, error: 'This link no longer works.', stale: true };
    await startSession(identity);
    next = await landingPage(identity, String(formData.get('lease') ?? ''));
  } catch (error) {
    if (error instanceof WrongPasswordError)
      return { attempt, password: 'That isn’t the password for this email.' };
    return { attempt, error: 'Your password could not be saved. Try again.' };
  }
  redirect(next);
}
