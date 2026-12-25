'use server';

import { acceptInvite, landingPage } from '@/lib/auth/accounts';
import { enter, type PasswordState } from '../../enter';

/** Ends an invite: the account gets its password, and whoever chose it is signed in. */
export async function chooseFirstPasswordAction(
  previous: PasswordState,
  form: FormData,
): Promise<PasswordState> {
  return enter(previous, form, acceptInvite, (identity) =>
    landingPage(identity, String(form.get('lease') ?? '')),
  );
}
