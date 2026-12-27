import type { EmailDelivery } from '@prisma/client';
import { sessionChannel, type OpenChannel } from '@/lib/mail/channel';
import { MailPaceError } from '@/lib/mail/pace';
import { mailProblem, mailStatus, type InviteResult } from '@/lib/mail/status';
import { AccountError, inviteTenant } from './accounts';
import type { AuthSession } from './session';

/** Sends an invite for a manager, and answers with what became of it in words they can use. */
export async function inviteResult(
  session: AuthSession,
  send: (channel: OpenChannel) => Promise<EmailDelivery>,
): Promise<InviteResult> {
  const channel = await sessionChannel(session);
  if (channel.mode === 'off') return { message: channel.reason };
  try {
    return { mail: mailStatus(await send(channel)) };
  } catch (error) {
    if (error instanceof AccountError || error instanceof MailPaceError)
      return { message: error.message };
    throw error;
  }
}

/** Emails tenants the link to choose a password, and says what went wrong with that. */
export async function emailLogins(
  session: AuthSession,
  tenants: { id: string; name: string }[],
): Promise<string[]> {
  const problems: string[] = [];
  for (const { id, name } of tenants) {
    const { mail, message } = await inviteResult(session, (channel) =>
      inviteTenant(session, id, channel),
    );
    const problem = message ? `No login for ${name}: ${message}` : mailProblem(mail ?? null, name);
    if (problem) problems.push(problem);
  }
  return problems;
}
