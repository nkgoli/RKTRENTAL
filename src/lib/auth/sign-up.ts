import { createHash, randomBytes } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { mailHtml, mailSubject, mailText, type MailContent } from '@/lib/mail/layout';
import { haveAccountMail, signUpMail } from '@/lib/mail/messages';
import { publicOrigin } from '@/lib/mail/origin';
import {
  boundedSend,
  sharedMail,
  type ReminderTransport,
} from '@/lib/notifications/reminder-transport';
import { isSandboxEnabled } from '@/lib/providers/sandbox';
import { authenticateCredentials } from './credentials';
import { hashFor, takePassword } from './first-password';
import { inUse, lockEmail, usersWith, type LoginUser } from './logins';
import { hashPassword } from './password';
import type { SessionIdentity } from './session';
import type { SignUpFields } from './sign-up-fields';

/**
 * A landlord opens an account of their own: they say who they are, follow the link in the email and
 * choose a password. Until then there is no account, only a row in `SignUp` for a day.
 */

type Environment = Record<string, string | undefined>;

/**
 * Whether anybody can, and how the link gets to them. A sandbox lets them unless it is told not to;
 * in live use somebody has to open it, and email has to work.
 */
export function signUpMode(env: Environment = process.env): 'off' | 'sandbox' | 'live' {
  const wanted = env.ROCKETRENTAL_SIGN_UP?.trim().toLowerCase();
  if (wanted === 'closed') return 'off';
  if (isSandboxEnabled(env)) return 'sandbox';
  if (wanted !== 'open') return 'off';
  try {
    sharedMail(env);
    publicOrigin(null, { env });
    return 'live';
  } catch {
    return 'off';
  }
}

/** What they agree to, where it was set. */
export function legalPages(env: Environment = process.env): { terms?: string; privacy?: string } {
  const page = (value?: string) =>
    /^https:\/\/\S+$/.test(value?.trim() ?? '') ? value : undefined;
  return { terms: page(env.ROCKETRENTAL_TERMS_URL), privacy: page(env.ROCKETRENTAL_PRIVACY_URL) };
}

/* -------------------------------------------------------------------------------- Asking for one */

export const SIGN_UP_TTL_MS = 24 * 60 * 60_000;
/** An email is never sent sooner after the one before, nor more often in a day. */
const PACE_MS = 60_000;
const MOST_A_DAY = 5;

const hashOf = (token: string) => createHash('sha256').update(token).digest('hex');

type Options = { client?: PrismaClient; now?: number };

/** Keeps who asked, and says what the link is made with. Null when they just got one. */
export async function askForAccount(
  { name, email: typed, company }: SignUpFields,
  { client = db, now = Date.now(), paced = true }: Options & { paced?: boolean } = {},
): Promise<string | null> {
  const token = randomBytes(32).toString('base64url');
  const email = typed.toLowerCase();
  return client.$transaction(async (tx) => {
    await lockEmail(tx, email);
    await tx.signUp.deleteMany({ where: { expiresAt: { lte: new Date(now) } } });
    if (paced) {
      const before = await tx.signUp.findMany({ where: { email }, select: { createdAt: true } });
      const soon = before.some(({ createdAt }) => createdAt.getTime() > now - PACE_MS);
      if (soon || before.length >= MOST_A_DAY) return null;
    }
    await tx.signUp.create({
      data: {
        tokenHash: hashOf(token),
        email,
        name,
        company: company || null,
        createdAt: new Date(now),
        expiresAt: new Date(now + SIGN_UP_TTL_MS),
      },
    });
    return token;
  });
}

const landlord = (user: LoginUser) => user.role === 'MANAGER' && inUse(user);

/** The email they get: the link to go on with, or that they have an account already. */
export async function answerMail(
  token: string,
  origin: string,
  { client = db, now = Date.now() }: Options = {},
): Promise<{ recipient: string; content: MailContent } | null> {
  const asked = await waiting(token, client, now);
  if (!asked) return null;
  const has = (await usersWith(asked.email, client)).some(landlord);
  return {
    recipient: asked.email,
    content: has
      ? haveAccountMail({ url: `${origin}/sign-in` })
      : signUpMail({ url: `${origin}/sign-up/${token}` }),
  };
}

/** Emails whoever asked. Nobody else is told what became of it. */
export async function sendSignUp(
  asked: SignUpFields,
  {
    client = db,
    now = Date.now(),
    env = process.env,
    transport = sharedMail(env),
  }: Options & { env?: Environment; transport?: ReminderTransport } = {},
): Promise<void> {
  const origin = publicOrigin(null, { env });
  const token = await askForAccount(asked, { client, now });
  const mail = token && (await answerMail(token, origin, { client, now }));
  if (!mail) return;
  const { content, recipient } = mail;
  const { status, errorCode } = await boundedSend(transport, {
    id: randomBytes(12).toString('hex'),
    recipient,
    subject: mailSubject(content),
    body: mailText(content),
    html: mailHtml(content),
    senderName: content.from,
  });
  if (status === 'FAILED') console.warn('A sign-up email was not sent', { errorCode });
}

/* ------------------------------------------------------------------------------- Opening it */

const waiting = (token: string, client: PrismaClient, now: number) =>
  /^[\w-]{43}$/.test(token)
    ? client.signUp.findFirst({
        where: { tokenHash: hashOf(token), expiresAt: { gt: new Date(now) } },
      })
    : null;

/** Whose link it is, or null when it is too old, was used or was never ours. */
export async function readSignUp(
  token: string,
  { client = db, now = Date.now() }: Options = {},
): Promise<{
  id: string;
  email: string;
  name: string;
  company: string | null;
  /** They have a password already, as somebody's tenant or owner. */
  known: boolean;
} | null> {
  const asked = await waiting(token, client, now);
  if (!asked) return null;
  const accounts = await usersWith(asked.email, client);
  if (accounts.some(landlord)) return null;
  const { id, email, name, company } = asked;
  return { id, email, name, company, known: accounts.some(inUse) };
}

/** Opens the account and says who that is. Null when the link no longer holds. */
export async function createAccount(
  token: string,
  password: string,
  {
    client = db,
    now = Date.now(),
    hash = hashPassword,
    authenticate = authenticateCredentials,
  }: Options & {
    hash?: typeof hashPassword;
    authenticate?: typeof authenticateCredentials;
  } = {},
): Promise<SessionIdentity | null> {
  const asked = await readSignUp(token, { client, now });
  if (!asked) return null;
  const { id, email, name, company, known } = asked;
  const given = await takePassword(email, password, known, { authenticate, hash });
  if (!given) return null;
  return client.$transaction(async (tx) => {
    await lockEmail(tx, email);
    const accounts = await usersWith(email, tx);
    const passwordHash = hashFor(accounts, given);
    if (!passwordHash || accounts.some(landlord)) return null;
    // Of two people with the same link, one gets it. Their other links have done their work too.
    const { count } = await tx.signUp.deleteMany({ where: { id } });
    if (!count) return null;
    await tx.signUp.deleteMany({ where: { email } });
    const { users } = await tx.organization.create({
      data: {
        name: company ?? name,
        users: { create: { role: 'MANAGER', email, name, passwordHash } },
      },
      select: { users: true },
    });
    const [user] = users;
    return {
      subjectId: user.id,
      organizationId: user.organizationId,
      authVersion: user.updatedAt.getTime(),
      email,
      name,
      role: 'MANAGER' as const,
      ...(known ? { several: true } : {}),
    };
  });
}
