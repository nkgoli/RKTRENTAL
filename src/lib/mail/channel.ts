import type { PrismaClient } from '@prisma/client';
import { headers } from 'next/headers';
import type { AuthSession } from '@/lib/auth/session';
import { db } from '@/lib/db/client';
import {
  ReminderError,
  reminderTransport,
  type ReminderTransport,
} from '@/lib/notifications/reminder-transport';
import { publicOrigin } from './origin';

/** How emails with a link to the app leave: really, only kept to be looked at, or not at all. */
export type MailChannel =
  | { mode: 'live' | 'sandbox'; origin: string; transport: ReminderTransport }
  | { mode: 'off'; reason: string };
export type OpenChannel = Exclude<MailChannel, { mode: 'off' }>;
/** The manager an email comes from. */
export type Sender = Pick<AuthSession, 'organizationId' | 'subjectId' | 'name' | 'email'>;

const REASONS: Record<string, string> = {
  TRANSPORT_UNCONFIGURED: 'Email isn’t set up.',
  SANDBOX_LIVE_PROVIDER_BLOCKED: 'The sandbox can’t use a connected mail server.',
  NO_ADDRESS: 'The app’s address for links in emails isn’t set.',
};

/** The channel for whoever is asking, from the address they are using the app at. */
export async function sessionChannel({
  organizationId,
}: Pick<AuthSession, 'organizationId'>): Promise<MailChannel> {
  const request = await headers();
  const host = request.get('host');
  const scheme = request.get('x-forwarded-proto')?.split(',')[0].trim() || 'http';
  return mailChannel(
    organizationId,
    request.get('origin') ?? (host ? `${scheme}://${host}` : null),
  );
}

/** For somebody signed in: `requestOrigin` is trusted as far as a sandbox needs one. */
export async function mailChannel(
  organizationId: string,
  requestOrigin: string | null,
  {
    client = db,
    env = process.env,
  }: { client?: PrismaClient; env?: Record<string, string | undefined> } = {},
): Promise<MailChannel> {
  let transport: ReminderTransport;
  try {
    transport = await reminderTransport(organizationId, 'EMAIL', client, env);
  } catch (error) {
    if (!(error instanceof ReminderError)) throw error;
    return { mode: 'off', reason: REASONS[error.code] ?? REASONS.TRANSPORT_UNCONFIGURED };
  }
  try {
    const origin = publicOrigin(requestOrigin, { env, signedIn: true });
    return { mode: transport.name === 'mock' ? 'sandbox' : 'live', origin, transport };
  } catch {
    return { mode: 'off', reason: REASONS.NO_ADDRESS };
  }
}
