import { randomUUID } from 'node:crypto';
import { Prisma, type PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import type { MailChannel, OpenChannel } from '@/lib/mail/channel';
import type { MailContent } from '@/lib/mail/layout';
import { emailChangedMail, emailCodeMail, passwordChangedMail } from '@/lib/mail/messages';
import { MailPaceError, nextKey } from '@/lib/mail/pace';
import { sendMail } from '@/lib/mail/send';
import { mailStatus } from '@/lib/mail/status';
import { validEmail } from '@/lib/notifications/reminder-content';
import { neutralMail, type ReminderTransport } from '@/lib/notifications/reminder-transport';
import { awaitsSignature, emailTaken, signsInWith, TAKEN } from './accounts';
import { CredentialAttemptLimiter } from './credentials';
import { emailIs, sameEmail } from './email';
import { changeTo, createBackToken, openChange } from './email-back';
import { confirmedEmail, createEmailCode, type NewEmail } from './email-code';
import { lockEmail } from './logins';
import { hashPassword, verifyPasswordHash } from './password';
import { passwordProblem } from './recovery-fields';
import type { RecoveryIdentity } from './recovery-token';
import type { AuthSession } from './session';
import { ENTER_PASSWORD } from './sign-in';

/**
 * Somebody on the team changes what they sign in with. Both the password and the email take the
 * password they have now, and both sign every other device out (`hydrateCurrentSession`).
 */

type Person = Pick<AuthSession, 'subjectId' | 'organizationId'>;
type Login = RecoveryIdentity & { email: string; emailChange: Prisma.JsonValue };
type Refused<Problems> = { problems: Problems; message?: string };
export type PasswordProblems = Partial<Record<'current' | 'chosen', string>>;
export type EmailProblems = Partial<Record<'email' | 'password', string>>;
export type CodeProblems = { code?: string };

export type SentCode = {
  /** Shows, together with the code, which email is theirs. */
  token: string;
  email: string;
  /** Only in a sandbox, which emails nobody. */
  code?: string;
  /** A lease with their old email waits for signatures. */
  signing: boolean;
};
export type SavedEmail = Pick<SentCode, 'email' | 'signing'>;

type Options = {
  client?: PrismaClient;
  now?: number;
  tries?: CredentialAttemptLimiter;
};
const attempts = new CredentialAttemptLimiter();
const TOO_MANY = 'Too many tries. Try again in 15 minutes.';

const changed = () => ({ problems: {}, message: 'Your login has changed since. Reload the page.' });

const loginOf = (
  { subjectId, organizationId }: Person,
  client: PrismaClient,
): Promise<Login | null> =>
  client.user.findFirst({
    where: {
      ...{ id: subjectId, organizationId },
      role: { in: ['MANAGER', 'HELPER'] },
      passwordHash: { not: null },
    },
    select: {
      ...{ id: true, organizationId: true, email: true, emailChange: true },
      ...{ passwordHash: true, updatedAt: true },
    },
  });

/** Only as it was read: of two changes at once, one wins. */
const asRead = ({ id, organizationId, passwordHash, updatedAt }: Login) => ({
  ...{ id, organizationId, passwordHash, updatedAt },
});
/** Another version of the login, also within one millisecond. */
const nextVersion = ({ updatedAt }: Login, now: number) =>
  new Date(Math.max(now, updatedAt.getTime() + 1));

/** What is wrong with the password somebody says they have. */
async function passwordFault(
  login: Login,
  password: string,
  { now, tries }: Required<Pick<Options, 'now' | 'tries'>>,
): Promise<string | null> {
  const key = [`password:${login.id}`];
  if (tries.isLocked(key, now)) return TOO_MANY;
  // Counted before it is checked, so that many at once are no way around it.
  tries.recordFailure(key, now);
  if (!(await verifyPasswordHash(password, login.passwordHash))) return 'That isn’t your password.';
  tries.clear(key);
  return null;
}

/** A new password, also for their other accounts with this email that have the same one. */
export async function changePassword(
  person: Person,
  { current, chosen }: { current: string; chosen: string },
  { client = db, now = Date.now(), tries = attempts }: Options = {},
): Promise<{ saved: true } | Refused<PasswordProblems>> {
  const login = await loginOf(person, client);
  if (!login) return changed();
  const problems: PasswordProblems = {
    ...(current ? {} : { current: ENTER_PASSWORD }),
    ...(passwordProblem(chosen) && { chosen: passwordProblem(chosen) }),
  };
  if (Object.keys(problems).length) return { problems };
  const fault = await passwordFault(login, current, { now, tries });
  if (fault) return { problems: { current: fault } };
  if (chosen === current) return { problems: { chosen: 'That’s your password already.' } };

  const { email, passwordHash: before } = login;
  const next = { passwordHash: await hashPassword(chosen), updatedAt: nextVersion(login, now) };
  const done = await client.$transaction(async (tx) => {
    await lockEmail(tx, email);
    const { count } = await tx.user.updateMany({ where: asRead(login), data: next });
    if (!count) return false;
    await tx.user.updateMany({
      where: { id: { not: login.id }, email: emailIs(email), passwordHash: before },
      data: next,
    });
    return true;
  });
  return done ? { saved: true } : changed();
}

/** What they sign in with here from now on. At other landlords, their email stays as it is. */
async function moveTo(
  login: Login,
  to: NewEmail,
  { client, now }: Required<Pick<Options, 'client' | 'now'>>,
): Promise<'moved' | 'taken' | 'changed'> {
  const { organizationId } = login;
  const { email } = to;
  return client.$transaction(async (tx) => {
    // From here on, nobody else gets it.
    if (await signsInWith(tx, organizationId, email)) return 'taken';
    if (await emailTaken(organizationId, to, tx)) return 'taken';
    const { count } = await tx.user.updateMany({
      where: asRead(login),
      data: {
        email,
        updatedAt: nextVersion(login, now),
        emailChange: changeTo(login, email, now) ?? Prisma.DbNull,
      },
    });
    return count ? 'moved' : 'changed';
  });
}

/**
 * The first step to another email: a code goes there, to show that it is theirs. Where no emails go
 * out nobody can be asked for one, and the password alone has to do.
 */
export async function askForEmail(
  person: Person,
  typed: { email: string; password: string },
  channel: MailChannel,
  {
    client = db,
    now = Date.now(),
    tries = attempts,
    neutral = neutralMail(),
  }: Options & { neutral?: ReminderTransport | null } = {},
): Promise<{ sent: SentCode } | { saved: SavedEmail } | Refused<EmailProblems>> {
  const login = await loginOf(person, client);
  if (!login) return changed();
  const { id, organizationId } = login;
  const email = typed.email.trim().toLowerCase();
  const problems: EmailProblems = {};
  if (!email) problems.email = 'Enter your new email.';
  else if (!validEmail(email)) problems.email = 'Enter a valid email address.';
  else if (sameEmail(email, login.email)) problems.email = 'That’s your email already.';
  if (!typed.password) problems.password = ENTER_PASSWORD;
  if (Object.keys(problems).length) return { problems };
  const fault = await passwordFault(login, typed.password, { now, tries });
  if (fault) return { problems: { password: fault } };
  // A sandbox shows the code, and a landlord's own mail server shows it to them.
  const to: NewEmail = { email, proven: channel.mode === 'live' && neutral !== null };
  if (await emailTaken(organizationId, to, client)) return { problems: { email: TAKEN } };
  const signing = await awaitsSignature(organizationId, { userId: id }, client);

  if (channel.mode === 'off') {
    const became = await moveTo(login, to, { client, now });
    if (became === 'moved') return { saved: { email, signing } };
    return became === 'taken' ? { problems: { email: TAKEN } } : changed();
  }

  let pace: string;
  try {
    pace = await nextKey(client, organizationId, `email-code:${id}`, email, now);
  } catch (error) {
    if (!(error instanceof MailPaceError)) throw error;
    return { problems: { email: error.message } };
  }
  const { code, token } = createEmailCode(login, to, { now });
  const mail = mailStatus(
    await sendMail(
      {
        // Two at once are two codes, each for whoever holds its token.
        eventKey: `${pace}:${randomUUID()}`,
        kind: 'EMAIL_CODE',
        ...{ organizationId, recipient: email, content: emailCodeMail({ code }) },
      },
      { client, transport: (to.proven && neutral) || channel.transport },
    ),
  );
  if (mail.state === 'failed') {
    const why = ['The code couldn’t be sent.', mail.problem].filter(Boolean).join(' ');
    return { problems: { email: why } };
  }
  return { sent: { token, email, signing, ...(channel.mode === 'sandbox' && { code }) } };
}

/** The second one: the code came back, so the email is theirs. */
export async function confirmEmail(
  person: Person,
  typed: { token: string; code: string },
  { client = db, now = Date.now(), tries = attempts }: Options = {},
): Promise<{ saved: { email: string } } | Refused<CodeProblems>> {
  const login = await loginOf(person, client);
  if (!login) return changed();
  const code = typed.code.replace(/\s/g, '');
  if (!code) return { problems: { code: 'Enter the code.' } };
  const key = [`code:${login.id}`];
  if (tries.isLocked(key, now)) return { problems: { code: TOO_MANY } };
  const confirmed = confirmedEmail(typed.token, code, login, { now });
  if (confirmed === 'old')
    return { problems: { code: 'This code no longer works. Send another one.' } };
  if (confirmed === 'wrong') {
    tries.recordFailure(key, now);
    return { problems: { code: 'That isn’t the code.' } };
  }
  tries.clear(key);
  const became = await moveTo(login, confirmed, { client, now });
  if (became === 'moved') return { saved: { email: confirmed.email } };
  return became === 'taken' ? { problems: { code: TAKEN } } : changed();
}

/* ----------------------------------------------------------------------- Telling them about it */

type Before = Pick<AuthSession, 'organizationId' | 'subjectId' | 'authVersion' | 'name' | 'email'>;

/**
 * Goes to the email they had when they asked for the change. If it was somebody else who did, this is
 * how they hear of it, and how they get their login back.
 */
export async function tellLoginChanged(
  { organizationId, subjectId, authVersion, name, email: recipient }: Before,
  /** The one they have from now on, or null when it was the password. */
  email: string | null,
  { origin, transport }: OpenChannel,
  {
    client = db,
    now = Date.now(),
    neutral = neutralMail(),
  }: Omit<Options, 'tries'> & { neutral?: ReminderTransport | null } = {},
): Promise<void> {
  const tell = (to: string, content: MailContent, through = transport) =>
    sendMail(
      {
        eventKey: `login-changed:${subjectId}:${authVersion}`,
        kind: 'LOGIN_CHANGED',
        ...{ organizationId, recipient: to, content },
      },
      { client, transport: through },
    );
  if (!email) {
    await tell(recipient, passwordChangedMail({ name, url: `${origin}/recover` }));
    return;
  }
  const login = await loginOf({ subjectId, organizationId }, client);
  const change = login && openChange(login, now);
  if (login && change) {
    const url = `${origin}/recover/${createBackToken(login, change, { now })}`;
    // Like a reset link: a landlord's own mail server gets it only where there is no other.
    await tell(change.before, emailChangedMail({ name, email, url }), neutral ?? transport);
  }
  if (!sameEmail(change?.before, recipient))
    await tell(recipient, emailChangedMail({ name, email }));
}
