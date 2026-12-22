import type { PrismaClient } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import { mailChannel, sessionChannel } from '@/lib/mail/channel';

const request = vi.hoisted(() => ({ headers: new Headers() }));
vi.mock('next/headers', () => ({ headers: async () => request.headers }));
vi.mock('@/lib/db/client', () => ({ db: { providerConnection: { findMany: async () => [] } } }));

const client = (...rows: object[]) =>
  ({ providerConnection: { findMany: async () => rows } }) as unknown as PrismaClient;
const server = {
  REMINDERS_LIVE_ENABLED: 'true',
  ROCKETRENTAL_APP_URL: 'https://rentals.example',
  ROCKETRENTAL_SMTP_HOST: 'mail.example.invalid',
  ROCKETRENTAL_SMTP_PORT: '465',
  ROCKETRENTAL_SMTP_USER: 'synthetic-user',
  ROCKETRENTAL_SMTP_PASSWORD: 'synthetic-password',
  ROCKETRENTAL_SMTP_FROM: 'office@example.invalid',
};
const open = (
  env: Record<string, string | undefined>,
  asked: string | null = null,
  rows = client(),
) => mailChannel('org', asked, { client: rows, env });

describe('how emails leave', () => {
  it('sends them once a mail server and the app’s address are set', async () => {
    expect(await open(server)).toMatchObject({
      mode: 'live',
      origin: 'https://rentals.example',
      transport: { name: 'smtp' },
    });
  });

  it('says what is missing instead of sending', async () => {
    const reason = async (...args: Parameters<typeof open>) => {
      const channel = await open(...args);
      return channel.mode === 'off' ? channel.reason : channel.mode;
    };
    expect(await reason({})).toBe('Email isn’t set up.');
    expect(await reason({ ...server, ROCKETRENTAL_SMTP_PASSWORD: undefined })).toBe(
      'Email isn’t set up.',
    );
    // Links from the address of a request could be made to lead anywhere.
    expect(
      await reason({ ...server, ROCKETRENTAL_APP_URL: undefined }, 'https://attacker.example'),
    ).toBe('The app’s address for links in emails isn’t set.');
    expect(
      await reason(
        { ROCKETRENTAL_SANDBOX: 'true' },
        'http://localhost:3000',
        client({ provider: 'smtp', status: 'CONNECTED' }),
      ),
    ).toBe('The sandbox can’t use a connected mail server.');
  });

  it('only keeps them in a sandbox, even with a mail server set up', async () => {
    const sandbox = { ...server, ROCKETRENTAL_SANDBOX: 'true', ROCKETRENTAL_APP_URL: undefined };
    expect(await open(sandbox, 'http://localhost:3000')).toMatchObject({
      mode: 'sandbox',
      origin: 'http://localhost:3000',
      transport: { name: 'mock' },
    });
  });

  it('takes the address in use from the request', async () => {
    vi.stubEnv('ROCKETRENTAL_SANDBOX', 'true');
    vi.stubEnv('ROCKETRENTAL_APP_URL', '');
    const at = async (headers: Record<string, string>) => {
      request.headers = new Headers(headers);
      const channel = await sessionChannel({ organizationId: 'org' });
      return channel.mode === 'off' ? channel.mode : channel.origin;
    };
    expect(await at({ origin: 'http://localhost:3100', host: 'localhost:3100' })).toBe(
      'http://localhost:3100',
    );
    // A page is asked for without an origin.
    expect(await at({ host: 'preview.example', 'x-forwarded-proto': 'https, http' })).toBe(
      'https://preview.example',
    );
    expect(await at({ host: 'localhost:3100' })).toBe('http://localhost:3100');
    expect(await at({})).toBe('off');
    vi.unstubAllEnvs();
  });
});
