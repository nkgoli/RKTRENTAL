import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { authSecret, RECOVERY_TOKEN_TTL_MS, type RecoveryIdentity } from './recovery-token';

/**
 * Six digits show that an email is somebody's own: they are sent there and typed in here. Nothing of
 * it is stored. The browser holds a token meanwhile, which only the server can check, and only with
 * the code. Either of the two is worth nothing without the other.
 */

export type NewEmail = {
  email: string;
  /** Only its reader could know the code. */
  proven: boolean;
};
type Claims = NewEmail & {
  subjectId: string;
  organizationId: string;
  authVersion: number;
  expiresAt: number;
  nonce: string;
};
type Options = { now?: number; secret?: string };

const signature = (payload: string, code: string, user: RecoveryIdentity, secret?: string) =>
  createHmac('sha256', authSecret(secret))
    .update('rocketrental-email-change-v1\0')
    .update(user.passwordHash ?? '')
    .update('\0')
    .update(`${code}\0${payload}`)
    .digest();

export function createEmailCode(
  user: RecoveryIdentity,
  { email, proven }: NewEmail,
  { now = Date.now(), secret }: Options = {},
): { code: string; token: string } {
  const code = String(randomInt(1_000_000)).padStart(6, '0');
  const claims: Claims = {
    subjectId: user.id,
    organizationId: user.organizationId,
    authVersion: user.updatedAt.getTime(),
    ...{ email, proven },
    expiresAt: now + RECOVERY_TOKEN_TTL_MS,
    nonce: randomBytes(24).toString('base64url'),
  };
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
  return {
    code,
    token: `${payload}.${signature(payload, code, user, secret).toString('base64url')}`,
  };
}

/** The email that somebody has shown to be theirs, or why it isn't yet. */
export function confirmedEmail(
  token: string,
  code: string,
  user: RecoveryIdentity,
  { now = Date.now(), secret }: Options = {},
): NewEmail | 'wrong' | 'old' {
  if (token.length > 2048 || !/^[\w-]+\.[\w-]{43}$/.test(token)) return 'old';
  const [payload, given] = token.split('.');
  let claims: Partial<Claims>;
  try {
    claims = Object(JSON.parse(Buffer.from(payload, 'base64url').toString()));
  } catch {
    return 'old';
  }
  // Another account, or theirs with another password or another email since.
  if (
    claims.subjectId !== user.id ||
    claims.organizationId !== user.organizationId ||
    claims.authVersion !== user.updatedAt.getTime() ||
    typeof claims.email !== 'string' ||
    !(claims.expiresAt! > now)
  )
    return 'old';
  // Nothing in it counts before this.
  return timingSafeEqual(Buffer.from(given, 'base64url'), signature(payload, code, user, secret))
    ? { email: claims.email, proven: claims.proven === true }
    : 'wrong';
}
