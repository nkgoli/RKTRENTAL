import { createHash, randomUUID } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { InvitationError } from '@/lib/applications/invitation-policy';
import { createInvitation, manageInvitation, type Manager } from '@/lib/applications/invitations';
import { db } from '@/lib/db/client';
import { validEmail } from '@/lib/notifications/reminder-content';
import { reminderTransport } from '@/lib/notifications/reminder-transport';

export class InviteError extends Error {
  constructor(
    message: string,
    public readonly field?: 'name' | 'email',
  ) {
    super(message);
  }
}

type Mail = 'sent' | 'test' | 'none';
const MAILS: Record<string, Mail> = { ACCEPTED: 'sent', MOCK_RECORDED: 'test' };

/** The same press sends one email, even if it arrives twice. Somebody else gets their own. */
function keyFor(...about: string[]) {
  const hex = createHash('sha256').update(about.join('\0')).digest('hex');
  return [
    ...[hex.slice(0, 8), hex.slice(8, 12)],
    ...[`5${hex.slice(13, 16)}`, `8${hex.slice(17, 20)}`, hex.slice(20, 32)],
  ].join('-');
}

/** Asks somebody to apply for a home: an invitation of their own, and an email with its link. */
export async function invitePerson(
  actor: Manager,
  person: { unitId: string; name: string; email: string; requestKey: string },
  {
    client = db,
    env = process.env,
    transport = reminderTransport,
  }: {
    client?: PrismaClient;
    env?: Record<string, string | undefined>;
    transport?: typeof reminderTransport;
  } = {},
): Promise<{ id: string; mail: Mail }> {
  const { unitId } = person;
  const [fullName, email] = [person.name.trim(), person.email.trim().toLowerCase()];
  const requestKey = keyFor(person.requestKey, unitId, fullName, email);
  if (fullName.length < 2 || fullName.length > 120)
    throw new InviteError('Enter their full name.', 'name');
  if (!validEmail(email)) throw new InviteError('Enter a valid email address.', 'email');
  const unit = await client.unit.findFirst({
    where: { id: unitId, organizationId: actor.organizationId },
    select: { propertyId: true },
  });
  if (!unit) throw new InviteError('Home not found.');
  try {
    // Whoever was asked before has an invitation already: it is sent again.
    const row = await createInvitation(
      actor,
      { fullName, email, propertyId: unit.propertyId, unitId, requestKey },
      client,
      env,
    );
    if (row.submittedAt) throw new InviteError('They have applied for this home already.', 'email');
    let { generation } = row;
    if (row.expiresAt <= new Date()) {
      const renewed = { intent: 'renew', generation, requestKey: randomUUID() };
      await manageInvitation(actor, row.id, renewed, client, env);
      generation += 1;
    }
    const send = { intent: 'send', generation, requestKey };
    await manageInvitation(actor, row.id, send, client, env, transport);
    const attempt = await client.applicationInvitationAttempt.findUnique({
      where: { invitationId_requestKey: { invitationId: row.id, requestKey } },
      select: { status: true },
    });
    return { id: row.id, mail: MAILS[attempt?.status ?? ''] ?? 'none' };
  } catch (error) {
    if (error instanceof InvitationError) throw new InviteError(error.message);
    throw error;
  }
}
