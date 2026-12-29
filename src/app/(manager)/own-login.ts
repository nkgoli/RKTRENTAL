'use server';

import { revalidatePath } from 'next/cache';
import { requireTeam } from '@/lib/auth/access';
import { accountsOf } from '@/lib/auth/logins';
import { askForEmail, changePassword, confirmEmail, tellLoginChanged } from '@/lib/auth/own-login';
import { startSession } from '@/lib/auth/server-session';
import type { AuthSession } from '@/lib/auth/session';
import { sessionChannel } from '@/lib/mail/channel';
import { sendAfterwards } from '@/lib/mail/news';

const text = (data: FormData, name: string) => String(data.get(name) ?? '');

/** This browser stays signed in, as the only one, and the email they had is told about it. */
async function changed(session: AuthSession, newEmail: string | null) {
  const { subjectId, email, expiresAt: until } = session;
  const accounts = await accountsOf({ subjectId, email: newEmail ?? email });
  const own = accounts.find((account) => account.subjectId === subjectId);
  if (own) await startSession(own, { until });
  revalidatePath('/', 'layout');
  sendAfterwards(
    session,
    'Email about a changed login',
    (_, channel) => tellLoginChanged(session, newEmail, channel),
    { atOnce: true },
  );
}

/** A new password for somebody on the team, who has to know the one they have. */
export async function changePasswordAction(data: FormData) {
  const session = await requireTeam();
  const answer = await changePassword(session, {
    current: text(data, 'current'),
    chosen: text(data, 'chosen'),
  });
  if ('saved' in answer) await changed(session, null);
  return answer;
}

/** Another email to sign in with: sends a code to it, or changes it where no emails go out. */
export async function askForEmailAction(data: FormData) {
  const session = await requireTeam();
  const typed = { email: text(data, 'email'), password: text(data, 'password') };
  const answer = await askForEmail(session, typed, await sessionChannel(session));
  if ('saved' in answer) await changed(session, answer.saved.email);
  return answer;
}

/** The code came back, so the email is theirs. */
export async function confirmEmailAction(token: string, data: FormData) {
  const session = await requireTeam();
  const answer = await confirmEmail(session, { token: String(token), code: text(data, 'code') });
  if ('saved' in answer) await changed(session, answer.saved.email);
  return answer;
}
