import { describe, expect, it, vi } from 'vitest';
import { confirmedEmail, createEmailCode, type NewEmail } from '@/lib/auth/email-code';
import { RECOVERY_TOKEN_TTL_MS, type RecoveryIdentity } from '@/lib/auth/recovery-token';

const secret = 'test-recovery-secret-long-enough-for-signing';
const now = Date.UTC(2026, 11, 29, 12);
const jordan: RecoveryIdentity = {
  id: 'jordan',
  organizationId: 'mills-homes',
  passwordHash: 'stored-hash',
  updatedAt: new Date(now - 1000),
};
const asked: NewEmail = { email: 'jordan@new.example', proven: true };
const send = (over: Partial<NewEmail> = {}, at = now) =>
  createEmailCode(jordan, { ...asked, ...over }, { now: at, secret });
const check = (
  { token, code }: { token: string; code: string },
  user: Partial<RecoveryIdentity> = {},
  at = now,
) => confirmedEmail(token, code, { ...jordan, ...user }, { now: at, secret });
/** The same token with something else in it. */
const forged = (token: string, change: object) => {
  const [payload, signature] = token.split('.');
  const claims = { ...JSON.parse(Buffer.from(payload!, 'base64url').toString()), ...change };
  return `${Buffer.from(JSON.stringify(claims)).toString('base64url')}.${signature}`;
};

describe('the code for a new email', () => {
  it('is six digits, which say whose the email is for a quarter of an hour', () => {
    const sent = send();
    expect(sent.code).toMatch(/^\d{6}$/);
    expect(check(sent)).toEqual(asked);
    expect(check(sent, {}, now + RECOVERY_TOKEN_TTL_MS - 1)).toEqual(asked);
    expect(check(sent, {}, now + RECOVERY_TOKEN_TTL_MS)).toBe('old');
    // Whether only its reader could know the code goes along.
    expect(check(send({ proven: false }))).toEqual({ ...asked, proven: false });
  });

  it('keeps the zeros it starts with', async () => {
    vi.resetModules();
    vi.doMock('node:crypto', async (original) => ({
      ...(await original<typeof import('node:crypto')>()),
      randomInt: (most: number) => (most === 1_000_000 ? 42 : -1),
    }));
    const { createEmailCode } = await import('@/lib/auth/email-code');
    expect(createEmailCode(jordan, asked, { now, secret }).code).toBe('000042');
    vi.doUnmock('node:crypto');
    vi.resetModules();
  });

  it('is not in what the browser holds, and fits only that', () => {
    const [one, two] = [send(), send()];
    const payload = Buffer.from(one.token.split('.')[0]!, 'base64url').toString();
    expect(payload).toContain(asked.email);
    expect(payload).not.toContain(one.code);
    expect(one.token).not.toBe(two.token);
    const other = one.code === '123456' ? '123457' : '123456';
    expect(check({ ...one, code: other })).toBe('wrong');
    expect(check({ token: one.token, code: '' })).toBe('wrong');
    if (one.code !== two.code) expect(check({ token: one.token, code: two.code })).toBe('wrong');
  });

  it('counts for nobody else, and for no login that has changed since', () => {
    const sent = send();
    expect(check(sent, { id: 'robin' })).toBe('old');
    expect(check(sent, { organizationId: 'other-homes' })).toBe('old');
    expect(check(sent, { updatedAt: new Date(now) })).toBe('old');
    // The version always goes along with it. Without that, the password alone would do, too.
    expect(check(sent, { passwordHash: 'another-hash' })).toBe('wrong');
  });

  it('can’t be made to say something else', () => {
    const sent = send({ proven: false });
    for (const change of [
      { email: 'somebody@else.example' },
      { proven: true },
      { expiresAt: now + 2 * RECOVERY_TOKEN_TTL_MS },
    ])
      expect(check({ ...sent, token: forged(sent.token, change) })).toBe('wrong');
    const [payload, signature] = sent.token.split('.') as [string, string];
    const text = (value: string) => Buffer.from(value).toString('base64url');
    for (const token of [
      '',
      payload,
      `${payload}.`,
      `${payload}.short`,
      `.${signature}`,
      `${payload}.${signature}.${signature}`,
      `${text('not json')}.${signature}`,
      `${text('null')}.${signature}`,
      `${'x'.repeat(2048)}.${signature}`,
      forged(sent.token, { email: 7 }),
      forged(sent.token, { expiresAt: undefined }),
    ])
      expect(check({ token, code: sent.code }), token.slice(0, 40)).toBe('old');
    expect(
      confirmedEmail(sent.token, sent.code, jordan, { now, secret: `${secret}-of-another-app` }),
    ).toBe('wrong');
  });

  it('needs a secret to sign it with', () => {
    expect(() => createEmailCode(jordan, asked, { now, secret: 'short' })).toThrow(
      'Recovery signing is unavailable',
    );
  });
});
