'use server';

import { createAccount } from '@/lib/auth/sign-up';
import { enter, type PasswordState } from '../../enter';

/** Opens the account somebody asked for and signs them in. */
export async function createAccountAction(
  previous: PasswordState,
  form: FormData,
): Promise<PasswordState> {
  return enter(previous, form, createAccount, () => '/dashboard');
}
