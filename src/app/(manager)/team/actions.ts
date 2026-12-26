'use server';

import { requireManagerRole } from '@/lib/auth/access';
import { AccountError, EmailTakenError } from '@/lib/auth/accounts';
import { inviteResult } from '@/lib/auth/invite-result';
import type { InviteResult } from '@/lib/mail/status';
import { inviteMember, OwnsHomesError, removeMember, saveMember } from '@/lib/team/service';
import { parseMember, type MemberErrors } from '@/lib/team/validation';

export type SavedMember = {
  saved: true;
  name: string;
  /** What became of the link to choose a password, when they needed one. */
  invite?: InviteResult;
};

/** Adds somebody to the team and emails them a link to get in, or saves what changed about them. */
export async function saveMemberAction(
  memberId: string | null,
  form: FormData,
): Promise<SavedMember | { problems: MemberErrors; message?: string }> {
  const session = await requireManagerRole();
  const parsed = parseMember(form);
  if (!parsed.ok) return { problems: parsed.errors };
  try {
    const known = memberId === null ? null : String(memberId);
    const { id, name, waits } = await saveMember(session, known, parsed.data);
    if (!waits) return { saved: true, name };
    const invite = await inviteResult(session, (channel) => inviteMember(session, id, channel));
    return { saved: true, name, invite };
  } catch (error) {
    if (error instanceof EmailTakenError) return { problems: { email: error.message } };
    if (error instanceof OwnsHomesError) return { problems: { access: error.message } };
    if (error instanceof AccountError) return { problems: {}, message: error.message };
    throw error;
  }
}

/** Emails somebody the link to choose a password again. */
export async function inviteMemberAction(memberId: string): Promise<InviteResult> {
  const session = await requireManagerRole();
  return inviteResult(session, (channel) => inviteMember(session, String(memberId), channel));
}

export async function removeMemberAction(memberId: string): Promise<void> {
  await removeMember(await requireManagerRole(), String(memberId));
}
