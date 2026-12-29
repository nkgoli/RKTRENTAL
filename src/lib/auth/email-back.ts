import { sameEmail } from './email';
import {
  createRecoveryToken,
  EMAIL_BACK_TTL_MS,
  verifyRecoveryToken,
  type RecoveryIdentity,
} from './recovery-token';

/**
 * Whoever knows a password can also change the email that goes with it (`own-login.ts`), and from then
 * on nothing reaches its owner any more. That is why the email they had before gets a link that takes
 * the login back for a week, whatever else was changed in the meantime.
 */

/** Kept with the login (`User.emailChange`). */
export type EmailChange = { before: string; at: number; to: string };
type Changed = { email: string; emailChange?: unknown };
type Login = Pick<RecoveryIdentity, 'id' | 'organizationId'> & Changed;
type Options = { now?: number; secret?: string };

/** The change that can be taken back, unless a manager has given the login to somebody else since. */
export function openChange(
  { email, emailChange }: Changed,
  now: number = Date.now(),
): EmailChange | null {
  const change = emailChange as EmailChange | null | undefined;
  return change && change.to === email && now < change.at + EMAIL_BACK_TTL_MS ? change : null;
}

/** What is kept when it gets another email. Of several within a week, the first one counts. */
export function changeTo(login: Changed, to: string, now: number): EmailChange | null {
  const { before, at } = openChange(login, now) ?? { before: login.email, at: now };
  // They went back to it themselves.
  return sameEmail(before, to) ? null : { before, at, to };
}

/** It stands for the change and not for the login, which may have another password by now. */
const signedAs = (
  { id, organizationId }: Login,
  { before, at }: EmailChange,
): RecoveryIdentity => ({ id, organizationId, passwordHash: before, updatedAt: new Date(at) });

export const createBackToken = (login: Login, change: EmailChange, options: Options = {}) =>
  createRecoveryToken(signedAs(login, change), { ...options, purpose: 'email-back' });

/** The email that a link gives back to a login, as long as it does. */
export function takesBack(token: string, login: Login, options: Options = {}): string | null {
  const change = openChange(login, options.now);
  return change &&
    verifyRecoveryToken(token, signedAs(login, change), { ...options, purpose: 'email-back' })
    ? change.before
    : null;
}
