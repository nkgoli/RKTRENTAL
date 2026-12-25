'use server';

import { after } from 'next/server';
import { CredentialAttemptLimiter, requestIp } from '@/lib/auth/credentials';
import { askForAccount, sendSignUp, signUpMode } from '@/lib/auth/sign-up';
import { signUpErrors, signUpFields, type SignUpState } from '@/lib/auth/sign-up-fields';

const requests = new CredentialAttemptLimiter();

/** Answers everybody alike: whether an email has an account is only said in that email. */
export async function signUpAction(previous: SignUpState, form: FormData): Promise<SignUpState> {
  const asked = signUpFields(form);
  const state = { ...asked, attempt: previous.attempt + 1 };
  const errors = signUpErrors(asked);
  if (errors) return { ...state, errors };
  const mode = signUpMode();
  if (mode === 'off')
    return { ...state, error: 'Accounts can’t be created right now. Try again later.' };
  if (mode === 'sandbox') {
    const token = await askForAccount(asked, { paced: false });
    return { ...state, sent: true, mail: `/sign-up/${token}/email` };
  }
  const keys = [`email:${asked.email.toLowerCase()}`, `ip:${await requestIp()}`];
  const now = Date.now();
  if (!requests.isLocked(keys, now)) {
    requests.recordFailure(keys, now);
    after(async () => {
      try {
        await sendSignUp(asked);
      } catch {
        console.warn('A sign-up email could not be sent');
      }
    });
  }
  return { ...state, sent: true };
}
