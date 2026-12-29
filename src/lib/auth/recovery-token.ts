import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const RECOVERY_TOKEN_TTL_MS = 15 * 60_000;
export const INVITE_TOKEN_TTL_MS = 7 * 24 * 60 * 60_000;
export const EMAIL_BACK_TTL_MS = 7 * 24 * 60 * 60_000;
/**
 * All of these links let someone choose a password. An invite is for an account that never had one,
 * and the last gives a login its old email back (`email-back.ts`).
 */
export type TokenPurpose = 'password-reset' | 'account-invite' | 'email-back';
const LIFETIMES: Record<TokenPurpose, number> = {
  'password-reset': RECOVERY_TOKEN_TTL_MS,
  'account-invite': INVITE_TOKEN_TTL_MS,
  'email-back': EMAIL_BACK_TTL_MS,
};
type TokenOptions = { now?: number; secret?: string; purpose?: TokenPurpose };

export type RecoveryIdentity = {
  id: string;
  organizationId: string;
  passwordHash: string | null;
  updatedAt: Date;
};
type Claims = {
  purpose: TokenPurpose;
  subjectId: string;
  organizationId: string;
  authVersion: number;
  issuedAt: number;
  expiresAt: number;
  nonce: string;
};

/** What links and codes are signed with. */
export function authSecret(value?: string): string {
  const configured = value ?? process.env.ROCKETRENTAL_AUTH_SECRET;
  if (!configured || configured.length < 32) throw new Error('Recovery signing is unavailable');
  return configured;
}

function signature(
  payload: string,
  user: RecoveryIdentity,
  purpose: TokenPurpose,
  signingSecret?: string,
): Buffer {
  return createHmac('sha256', authSecret(signingSecret))
    .update(`rocketrental-${purpose}-v1\0`)
    .update(user.passwordHash ?? '')
    .update('\0')
    .update(payload)
    .digest();
}

export function createRecoveryToken(user: RecoveryIdentity, options: TokenOptions = {}): string {
  const now = options.now ?? Date.now();
  const purpose = options.purpose ?? 'password-reset';
  const claims: Claims = {
    purpose,
    subjectId: user.id,
    organizationId: user.organizationId,
    authVersion: user.updatedAt.getTime(),
    issuedAt: now,
    expiresAt: now + LIFETIMES[purpose],
    nonce: randomBytes(24).toString('base64url'),
  };
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
  return `${payload}.${signature(payload, user, purpose, options.secret).toString('base64url')}`;
}

/**
 * These bounded claims identify a lookup only; callers must still verify the signature. Claims past
 * their time are left out unless `expired` asks for them, to say what became of a link.
 */
export function recoveryTokenClaims(
  token: string,
  now = Date.now(),
  purpose: TokenPurpose = 'password-reset',
  { expired = false } = {},
): Claims | null {
  if (token.length > 2048 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/.test(token)) return null;
  try {
    const claims = JSON.parse(
      Buffer.from(token.split('.')[0], 'base64url').toString(),
    ) as Partial<Claims>;
    if (
      claims.purpose !== purpose ||
      typeof claims.subjectId !== 'string' ||
      !claims.subjectId ||
      claims.subjectId.length > 128 ||
      typeof claims.organizationId !== 'string' ||
      !claims.organizationId ||
      claims.organizationId.length > 128 ||
      !Number.isSafeInteger(claims.authVersion) ||
      !Number.isSafeInteger(claims.issuedAt) ||
      !Number.isSafeInteger(claims.expiresAt) ||
      claims.issuedAt! > now ||
      (claims.expiresAt! <= now && !expired) ||
      claims.expiresAt! - claims.issuedAt! !== LIFETIMES[purpose] ||
      typeof claims.nonce !== 'string' ||
      !/^[A-Za-z0-9_-]{32}$/.test(claims.nonce)
    )
      return null;
    return claims as Claims;
  } catch {
    return null;
  }
}

export function verifyRecoveryToken(
  token: string,
  user: RecoveryIdentity,
  options: TokenOptions & { expired?: boolean } = {},
): boolean {
  const purpose = options.purpose ?? 'password-reset';
  const claims = recoveryTokenClaims(token, options.now, purpose, options);
  if (
    !claims ||
    claims.subjectId !== user.id ||
    claims.organizationId !== user.organizationId ||
    claims.authVersion !== user.updatedAt.getTime()
  )
    return false;
  try {
    const [payload, provided] = token.split('.');
    return timingSafeEqual(
      Buffer.from(provided, 'base64url'),
      signature(payload, user, purpose, options.secret),
    );
  } catch {
    return false;
  }
}
