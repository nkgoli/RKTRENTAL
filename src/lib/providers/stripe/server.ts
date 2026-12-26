import Stripe from 'stripe';
import { isSandboxEnabled } from '../sandbox';

type Environment = Record<string, string | undefined>;

/** Stripe, asked with this server's key. */
export type StripeServer = {
  stripe: Stripe;
  /** The key is for real money. */
  live: boolean;
};

/** What this code was written for. An update of the library brings a newer one, and says what changed. */
export const API_VERSION = '2026-12-16.endive';

/** Both tries of a request together stay below the minute that somebody waits for a payment. */
const TIMEOUT_MS = 20_000;

/** This server's key. A demo never takes real money: there, one that could counts as none. */
export function stripeKey(env: Environment = process.env): { key: string; live: boolean } | null {
  const key = env.STRIPE_SECRET_KEY?.trim() ?? '';
  const [, mode] = /^[sr]k_(test|live)_/.exec(key) ?? [];
  const live = mode === 'live';
  return !mode || (live && isSandboxEnabled(env)) ? null : { key, live };
}

let last: { from: string; server: StripeServer } | undefined;

/** Null while this server has no key. */
export function stripeServer(env: Environment = process.env): StripeServer | null {
  const found = stripeKey(env);
  if (!found) return null;
  const { key, live } = found;
  // The tests have a stand-in for Stripe. Real money never goes anywhere else.
  const base = live ? undefined : env.STRIPE_API_BASE;
  const from = `${key} ${base ?? ''}`;
  if (last?.from !== from) last = { from, server: { stripe: connect(key, base), live } };
  return last.server;
}

function connect(key: string, base: string | undefined) {
  const { protocol, hostname, port } = new URL(base ?? 'https://api.stripe.com');
  return new Stripe(key, {
    apiVersion: API_VERSION,
    protocol: protocol === 'http:' ? 'http' : 'https',
    host: hostname,
    port: port || (protocol === 'http:' ? 80 : 443),
    timeout: TIMEOUT_MS,
    maxNetworkRetries: 1,
    telemetry: false,
  });
}
