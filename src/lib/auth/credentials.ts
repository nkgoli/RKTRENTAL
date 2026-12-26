import { headers } from 'next/headers';
import { openedBy, usersWith, type LoginUser } from './logins';
import { verifyPasswordHash } from './password';
import type { SessionIdentity } from './session';

export { verifyPasswordHash };

const MAX_FAILURES = 5;
const FAILURE_WINDOW_MS = 15 * 60_000;
const LOCKOUT_MS = 15 * 60_000;

type FailureBucket = { count: number; windowStartedAt: number; lockedUntil: number };

/** Process-local fallback limiter. Deployments with multiple instances should also rate-limit at the edge. */
export class CredentialAttemptLimiter {
  private readonly buckets = new Map<string, FailureBucket>();

  constructor(private readonly most = MAX_FAILURES) {}

  isLocked(keys: string[], now: number): boolean {
    return keys.some((key) => {
      const bucket = this.buckets.get(key);
      if (!bucket) return false;
      if (bucket.lockedUntil > now) return true;
      if (now - bucket.windowStartedAt >= FAILURE_WINDOW_MS) this.buckets.delete(key);
      return false;
    });
  }

  recordFailure(keys: string[], now: number): void {
    for (const key of keys) {
      const current = this.buckets.get(key);
      const bucket =
        !current || now - current.windowStartedAt >= FAILURE_WINDOW_MS
          ? { count: 0, windowStartedAt: now, lockedUntil: 0 }
          : current;
      bucket.count += 1;
      if (bucket.count >= this.most) bucket.lockedUntil = now + LOCKOUT_MS;
      this.buckets.set(key, bucket);
    }
    if (this.buckets.size > 10_000) {
      for (const [key, bucket] of this.buckets) {
        if (bucket.lockedUntil <= now && now - bucket.windowStartedAt >= FAILURE_WINDOW_MS)
          this.buckets.delete(key);
        if (this.buckets.size <= 8_000) break;
      }
    }
  }

  clear(keys: string[]): void {
    for (const key of keys) this.buckets.delete(key);
  }
}

const defaultLimiter = new CredentialAttemptLimiter();

/** Where a request comes from, as far as the server in front of the app says. */
export async function requestIp(): Promise<string> {
  const requestHeaders = await headers();
  const direct = requestHeaders.get('x-real-ip')?.trim();
  const forwarded = requestHeaders.get('x-forwarded-for')?.split(',')[0]?.trim();
  return direct || forwarded || 'unknown';
}

/** The accounts that an email and its password open, or none. */
export async function authenticateCredentials(
  emailInput: string,
  password: string,
  options: {
    remoteAddress?: string;
    now?: number;
    limiter?: CredentialAttemptLimiter;
    findUsers?: (email: string) => Promise<LoginUser[]>;
    verify?: typeof verifyPasswordHash;
  } = {},
): Promise<SessionIdentity[]> {
  const email = emailInput.trim().toLowerCase();
  if (!email || !password || email.length > 254 || password.length > 1024) return [];

  const now = options.now ?? Date.now();
  const limiter = options.limiter ?? defaultLimiter;
  const ip = options.remoteAddress ?? (await requestIp());
  const rateKeys = [`email:${email}`, `ip:${ip}`];
  if (limiter.isLocked(rateKeys, now)) return [];

  const users = await (options.findUsers ?? usersWith)(email);
  const accounts = await openedBy(users, password, options.verify);
  if (accounts.length) limiter.clear(rateKeys);
  else limiter.recordFailure(rateKeys, now);
  return accounts;
}
