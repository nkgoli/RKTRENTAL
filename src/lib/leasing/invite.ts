import { createHash, randomUUID } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { fullName, InvitationError, type InvitedBy } from '@/lib/applications/invitation-policy';
import {
  addInvitation,
  changeInvitation,
  correctInvitation,
  invitedBy,
  withdrawInvitation,
  type Manager,
} from '@/lib/applications/invitations';
import { db } from '@/lib/db/client';
import { validEmail } from '@/lib/notifications/reminder-content';
import { reminderTransport } from '@/lib/notifications/reminder-transport';

export type InviteField = 'name' | 'email' | 'home';
export class InviteError extends Error {
  constructor(
    message: string,
    public readonly field?: InviteField,
  ) {
    super(message);
  }
}
/** They did what they were to be asked for. */
export class AppliedError extends InviteError {}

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

type Somebody = { unitId: string; name: string; email: string };
type Person = Somebody & { requestKey: string };
type Options = {
  client?: PrismaClient;
  env?: Record<string, string | undefined>;
  transport?: typeof reminderTransport;
};

function parse(person: Pick<Somebody, 'name' | 'email'>) {
  const name = fullName.safeParse(person.name);
  if (!name.success) throw new InviteError('Enter their full name.', 'name');
  const email = person.email.trim().toLowerCase();
  if (!validEmail(email)) throw new InviteError('Enter a valid email address.', 'email');
  return { fullName: name.data, email };
}

/** Says what goes wrong with an invitation in the form it was typed in. */
async function told<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (!(error instanceof InvitationError)) throw error;
    throw new InviteError(error.message, error.field as InviteField | undefined);
  }
}

/** Asks somebody to apply for a home: an invitation of their own, and an email with its link. */
export const invitePerson = async (actor: Manager, person: Person, options?: Options) =>
  invite(invitedBy(actor), person, options);

/** The same for whoever asks for the link themselves. */
export async function invite(
  by: InvitedBy,
  person: Person,
  { client = db, env = process.env, transport = reminderTransport }: Options = {},
): Promise<{ id: string; mail: Mail }> {
  const { unitId } = person;
  const who = parse(person);
  const requestKey = keyFor(person.requestKey, unitId, who.fullName, who.email);
  const unit = await client.unit.findFirst({
    where: { id: unitId, organizationId: by.organizationId },
    select: { propertyId: true },
  });
  if (!unit) throw new InviteError('Home not found.');
  return told(async () => {
    // Whoever was asked before has an invitation already: it is sent again.
    const row = await addInvitation(
      by,
      { ...who, propertyId: unit.propertyId, unitId, requestKey },
      client,
      env,
    );
    if (row.submittedAt)
      throw new AppliedError('They have applied for this home already.', 'email');
    let { generation } = row;
    if (row.expiresAt <= new Date()) {
      const renewed = { intent: 'renew', generation, requestKey: randomUUID() };
      await changeInvitation(by, row.id, renewed, client, env);
      generation += 1;
    }
    const send = { intent: 'send', generation, requestKey };
    await changeInvitation(by, row.id, send, client, env, transport);
    const attempt = await client.applicationInvitationAttempt.findUnique({
      where: { invitationId_requestKey: { invitationId: row.id, requestKey } },
      select: { status: true },
    });
    return { id: row.id, mail: MAILS[attempt?.status ?? ''] ?? 'none' };
  });
}

/** Puts right who was asked, or for which home, and says whether they need a new link. */
export const correctInvite = async (
  actor: Manager,
  id: string,
  person: Somebody,
  { client = db, env = process.env }: Pick<Options, 'client' | 'env'> = {},
): Promise<boolean> => {
  const corrected = { ...parse(person), unitId: person.unitId };
  if (!person.unitId) throw new InviteError('Choose a home.', 'home');
  return told(() => correctInvitation(invitedBy(actor), id, corrected, client, env));
};

/** Takes it back that somebody was asked. */
export const withdrawInvite = async (
  actor: Manager,
  id: string,
  { client = db }: Pick<Options, 'client'> = {},
): Promise<void> => told(() => withdrawInvitation(invitedBy(actor), id, client));
