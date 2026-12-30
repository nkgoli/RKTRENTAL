import type { PrismaClient } from '@prisma/client';
import { FROM_LISTING, invitationLink } from '@/lib/applications/invitation-policy';
import {
  getApplicantInvitation,
  invitationMail,
  invitationParts,
  invitedHome,
} from '@/lib/applications/invitations';
import { invitationLinkConfigurationError } from '@/lib/applications/link-config';
import { companyOf } from '@/lib/company/load';
import { db } from '@/lib/db/client';
import { AppliedError, invite, InviteError } from '@/lib/leasing/invite';
import { signedBy, type MailContent } from '@/lib/mail/layout';
import { appliedMail } from '@/lib/mail/messages';
import { sendMail } from '@/lib/mail/send';
import { newId } from '@/lib/new-id';
import { ReminderError, reminderTransport } from '@/lib/notifications/reminder-transport';
import type { Asking } from './ask';
import type { OpenHome } from './offered';

/**
 * Applying for a home that somebody found by its page. They say who they are and get the link by
 * email, so whoever applies is who they say, and nobody opens what somebody else has filled in.
 */

type Environment = Record<string, string | undefined>;
type Options = {
  client?: PrismaClient;
  env?: Environment;
  transport?: typeof reminderTransport;
  now?: Date;
};

const DAY_MS = 86_400_000;
/** More than these in a day don't come from people who look for a home. */
const MOST_A_DAY = 60;

/** Whether the link can get to them. A sandbox shows its email instead of sending it. */
export async function applyMode(
  organizationId: string,
  {
    client = db,
    env = process.env,
    transport = reminderTransport,
  }: Pick<Options, 'client' | 'env' | 'transport'> = {},
): Promise<'off' | 'sandbox' | 'live'> {
  if (invitationLinkConfigurationError(env)) return 'off';
  try {
    const { name } = await transport(organizationId, 'EMAIL', client, env);
    return name === 'mock' ? 'sandbox' : 'live';
  } catch (error) {
    if (error instanceof ReminderError) return 'off';
    throw error;
  }
}

type Row = NonNullable<Awaited<ReturnType<typeof getApplicantInvitation>>>;

/** To whoever asks for a link although they have applied. */
const doneMail = (row: Row, on: Date) =>
  signedBy(
    appliedMail({
      home: invitedHome({ ...row, createdBy: FROM_LISTING }),
      on,
      from: row.organization.name,
    }),
    companyOf(row.organization),
  );

/** What a sandbox would have sent to whoever has this link. */
export async function applicantMail(
  token: string,
  origin: string,
  client: PrismaClient = db,
): Promise<{ recipient: string; content: MailContent } | null> {
  const row = await getApplicantInvitation(token, client);
  return (
    row && {
      recipient: row.applicantEmail,
      content: row.submittedAt
        ? doneMail(row, row.submittedAt)
        : invitationMail(row, `${origin}/apply/${token}`),
    }
  );
}

/**
 * Emails somebody the link to apply, or that they have done so. Says the secret of the link, for a
 * sandbox that shows the email; null when none was made. The page itself tells nobody which it was.
 */
export async function sendApplyLink(
  { listing: { organizationId, unitId } }: Pick<OpenHome, 'listing'>,
  { name, email }: Pick<Asking, 'name' | 'email'>,
  { client = db, env = process.env, transport = reminderTransport, now = new Date() }: Options = {},
): Promise<string | null> {
  const sent = await client.applicationInvitationAttempt.count({
    where: {
      createdBy: FROM_LISTING,
      invitation: { organizationId, unitId },
      createdAt: { gt: new Date(now.getTime() - DAY_MS) },
    },
  });
  if (sent >= MOST_A_DAY) return null;
  let applied = false;
  try {
    const person = { unitId, name, email, requestKey: newId() };
    await invite({ organizationId, createdBy: FROM_LISTING }, person, { client, env, transport });
  } catch (error) {
    // Sent a moment ago, or too often: the last email still holds.
    if (!(error instanceof InviteError)) throw error;
    applied = error instanceof AppliedError;
  }
  const row = await client.applicationInvitation.findUnique({
    where: {
      organizationId_unitId_applicantEmail: { organizationId, unitId, applicantEmail: email },
    },
    include: invitationParts,
  });
  if (!row) return null;
  if (applied && row.submittedAt) {
    const channel = await transport(organizationId, 'EMAIL', client, env);
    if (channel.name !== 'mock')
      await sendMail(
        {
          organizationId,
          eventKey: `applied:${row.id}:${now.toISOString().slice(0, 10)}`,
          kind: 'APPLICATION',
          recipient: email,
          content: doneMail(row, row.submittedAt),
        },
        { client, env, transport: channel },
      );
  }
  return invitationLink(row.tokenCipher, env).split('/').at(-1)!;
}
