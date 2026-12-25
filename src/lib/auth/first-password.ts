import type { authenticateCredentials } from './credentials';
import { inUse, type LoginUser } from './logins';
import type { hashPassword } from './password';
import type { SessionIdentity } from './session';

/** What an account is opened with: a password somebody has already, or the first one they choose. */

/** Somebody has a password for this email already, and that was not it. */
export class WrongPasswordError extends Error {}

export type GivenPassword = { login: SessionIdentity } | { chosen: string };

/** Checks what was typed. Null when it can't be a password. */
export async function takePassword(
  email: string,
  password: string,
  /** Another account of theirs has a password, so they enter that one. */
  known: boolean,
  {
    authenticate,
    hash,
  }: { authenticate: typeof authenticateCredentials; hash: typeof hashPassword },
): Promise<GivenPassword | null> {
  if (!known)
    return password.length < 12 || password.length > 128 ? null : { chosen: await hash(password) };
  const [login] = await authenticate(email, password);
  if (!login) throw new WrongPasswordError();
  return { login };
}

/**
 * The hash for one more account of somebody, as `accounts` are while their email is held. Null when
 * they got a password, or another one, since: one email never has two.
 */
export function hashFor(accounts: readonly LoginUser[], given: GivenPassword): string | null {
  if ('chosen' in given) return accounts.some(inUse) ? null : given.chosen;
  const { subjectId, authVersion } = given.login;
  return (
    accounts.find(({ id, updatedAt }) => id === subjectId && updatedAt.getTime() === authVersion)
      ?.passwordHash ?? null
  );
}
