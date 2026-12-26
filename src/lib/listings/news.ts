import type { PrismaClient } from '@prisma/client';
import { FROM_LISTING } from '@/lib/applications/invitation-policy';
import { db } from '@/lib/db/client';
import { homeName } from '@/lib/homes/plan';
import type { MailContent } from '@/lib/mail/layout';
import { applicationMail, questionMail } from '@/lib/mail/messages';
import { publicOrigin } from '@/lib/mail/origin';
import { sendMail } from '@/lib/mail/send';
import { ReminderError, type ReminderTransport } from '@/lib/notifications/reminder-transport';

/** What a landlord hears about a home that is offered. In the app it waits under Leasing as well. */

export type NewsOptions = {
  client?: PrismaClient;
  env?: Record<string, string | undefined>;
  transport?: ReminderTransport;
  /** Where the request came to: enough for a sandbox on its own computer. */
  origin?: string | null;
};

/** Whoever offered the home or invited them; once they left, all who run the company. */
async function readers(organizationId: string, first: string | null, client: PrismaClient) {
  const managers = await client.user.findMany({
    where: { organizationId, role: 'MANAGER', passwordHash: { not: null } },
    select: { id: true, email: true, emailNotificationsEnabled: true },
  });
  const own = managers.filter(({ id }) => id === first);
  return (own.length ? own : managers).flatMap(({ email, emailNotificationsEnabled }) =>
    emailNotificationsEnabled ? email : [],
  );
}

async function tell(
  about: {
    organizationId: string;
    unitId: string;
    first: string | null;
    eventKey: string;
    kind: 'LISTING_QUESTION' | 'APPLICATION';
    replyTo?: string;
  },
  content: (home: string, url: string) => MailContent,
  { client = db, env = process.env, transport, origin = null }: NewsOptions,
) {
  const { organizationId, unitId, first, ...mail } = about;
  try {
    const url = `${publicOrigin(origin, { env })}/leasing?home=${unitId}`;
    const unit = await client.unit.findFirstOrThrow({
      where: { id: unitId, organizationId },
      select: {
        number: true,
        isImplicit: true,
        property: { select: { name: true } },
      },
    });
    const written = content(homeName(unit), url);
    for (const recipient of await readers(organizationId, first, client))
      await sendMail(
        { ...mail, organizationId, recipient, content: written },
        { client, env, transport },
      );
  } catch (error) {
    // Without a mail server it only waits in the app.
    if (!(error instanceof ReminderError))
      console.warn('News about a listing were not emailed', { kind: about.kind });
  }
}

/** Somebody asked something about a home. */
export async function tellQuestion(id: string, options: NewsOptions = {}): Promise<void> {
  const { client = db } = options;
  const asked = await client.listingQuestion.findUnique({
    where: { id },
    include: { listing: { select: { unitId: true, openedById: true } } },
  });
  if (!asked) return;
  const { organizationId, listing, name, email, phone, text } = asked;
  await tell(
    {
      organizationId,
      unitId: listing.unitId,
      first: listing.openedById,
      eventKey: `question:${id}`,
      kind: 'LISTING_QUESTION',
      replyTo: email,
    },
    (home, url) => questionMail({ who: name, text, email, phone, home, url }),
    options,
  );
}

/** Somebody applied for a home. */
export async function tellApplication(id: string, options: NewsOptions = {}): Promise<void> {
  const { client = db } = options;
  const applied = await client.application.findUnique({
    where: { id },
    select: {
      organizationId: true,
      unitId: true,
      applicantName: true,
      invitation: { select: { createdBy: true } },
      unit: { select: { listing: { select: { openedById: true } } } },
    },
  });
  if (!applied) return;
  const { organizationId, unitId, applicantName, invitation, unit } = applied;
  const inviter = invitation?.createdBy ?? null;
  await tell(
    {
      organizationId,
      unitId,
      first: inviter === FROM_LISTING ? (unit.listing?.openedById ?? null) : inviter,
      eventKey: `application:${id}`,
      kind: 'APPLICATION',
    },
    (home, url) => applicationMail({ who: applicantName, home, url }),
    options,
  );
}
