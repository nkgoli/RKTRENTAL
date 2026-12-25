import { redirect } from 'next/navigation';
import { WrongPasswordError } from '@/lib/auth/first-password';
import { passwordProblem } from '@/lib/auth/recovery-fields';
import { startSession } from '@/lib/auth/server-session';
import type { SessionIdentity } from '@/lib/auth/session';
import { ENTER_PASSWORD } from '@/lib/auth/sign-in';

export type PasswordState = {
  attempt: number;
  password?: string;
  error?: string;
  /** The link has died; another one helps. */
  stale?: boolean;
};

/** Opens an account with the password in a form, signs them in and goes where that leads. */
export async function enter(
  previous: PasswordState,
  form: FormData,
  open: (token: string, password: string) => Promise<SessionIdentity | null>,
  next: (identity: SessionIdentity) => Promise<string> | string,
): Promise<PasswordState> {
  const attempt = previous.attempt + 1;
  const password = String(form.get('password') ?? '');
  // Whoever has a password for another account of theirs doesn't choose one.
  const problem = form.get('known') ? !password && ENTER_PASSWORD : passwordProblem(password);
  if (problem) return { attempt, password: problem };
  let page: string;
  try {
    const identity = await open(String(form.get('token') ?? ''), password);
    if (!identity) return { attempt, error: 'This link no longer works.', stale: true };
    await startSession(identity);
    page = await next(identity);
  } catch (error) {
    if (error instanceof WrongPasswordError)
      return { attempt, password: 'That isn’t the password for this email.' };
    return { attempt, error: 'Your password could not be saved. Try again.' };
  }
  redirect(page);
}
