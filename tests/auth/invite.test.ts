import { describe, expect, it } from 'vitest';
import { emailIs, sameEmail } from '@/lib/auth/email';
import {
  createRecoveryToken,
  INVITE_TOKEN_TTL_MS,
  RECOVERY_TOKEN_TTL_MS,
  recoveryTokenClaims,
  verifyRecoveryToken,
} from '@/lib/auth/recovery-token';

const secret = 'test-invite-secret-long-enough-for-signing';
const now = 1_000_000;
const user = { id: 'user', organizationId: 'org', passwordHash: null, updatedAt: new Date(now) };
const invite = { purpose: 'account-invite', now, secret } as const;
const reset = { now, secret };

describe('invite links', () => {
  it('last seven days, where a reset lasts fifteen minutes', () => {
    const link = createRecoveryToken(user, invite);
    const holds = (at: number) => verifyRecoveryToken(link, user, { ...invite, now: at });
    expect(INVITE_TOKEN_TTL_MS).toBe(7 * 86_400_000);
    expect(holds(now + INVITE_TOKEN_TTL_MS - 1)).toBe(true);
    expect(holds(now + INVITE_TOKEN_TTL_MS)).toBe(false);
    // Whose it was can still be told, to help them on.
    const late = now + INVITE_TOKEN_TTL_MS;
    expect(recoveryTokenClaims(link, late, 'account-invite')).toBeNull();
    expect(recoveryTokenClaims(link, late, 'account-invite', { expired: true })?.subjectId).toBe(
      'user',
    );
  });

  it('cannot reset a password, nor can a reset link open an account', () => {
    const invited = createRecoveryToken(user, invite);
    const forgot = createRecoveryToken(user, reset);
    expect(verifyRecoveryToken(invited, user, reset)).toBe(false);
    expect(verifyRecoveryToken(forgot, user, invite)).toBe(false);
    // Not by relabeling the claims either: each kind is signed as what it is.
    const relabel = (token: string, purpose: string, lifetime: number) => {
      const [payload, signature] = token.split('.');
      const claims = JSON.parse(Buffer.from(payload, 'base64url').toString());
      const forged = { ...claims, purpose, expiresAt: claims.issuedAt + lifetime };
      return `${Buffer.from(JSON.stringify(forged)).toString('base64url')}.${signature}`;
    };
    expect(
      verifyRecoveryToken(relabel(forgot, 'account-invite', INVITE_TOKEN_TTL_MS), user, invite),
    ).toBe(false);
    expect(
      verifyRecoveryToken(relabel(invited, 'password-reset', RECOVERY_TOKEN_TTL_MS), user, reset),
    ).toBe(false);
  });

  it('end once the account changes or has a password', () => {
    const link = createRecoveryToken(user, invite);
    for (const change of [
      { updatedAt: new Date(now + 1) },
      { passwordHash: 'scrypt$hash' },
      { id: 'somebody-else' },
      { organizationId: 'elsewhere' },
    ])
      expect(verifyRecoveryToken(link, { ...user, ...change }, invite)).toBe(false);
  });
});

it('finds an account by exactly its email, whatever the case', () => {
  expect(emailIs(' Sam_Lee%1\\@Example.test ')).toEqual({
    equals: 'sam\\_lee\\%1\\\\@example.test',
    mode: 'insensitive',
  });
  expect(sameEmail(' Sam@Example.test', 'sam@example.test ')).toBe(true);
  expect(sameEmail('sam_lee@example.test', 'sam.lee@example.test')).toBe(false);
  expect(sameEmail(null, undefined)).toBe(true);
  expect(sameEmail(null, 'sam@example.test')).toBe(false);
});
