import nodemailer, { type Transporter } from 'nodemailer';
import twilio from 'twilio';
import type { PrismaClient, ReminderAttemptStatus } from '@prisma/client';
import { isSandboxEnabled } from '@/lib/providers/sandbox';
import { validEmail, validPhone, type Channel } from './reminder-content';

export class ReminderError extends Error {
  constructor(
    public readonly code: string,
    public readonly status = 409,
  ) {
    super(code);
  }
}
export type TransportMessage = {
  id: string;
  recipient: string;
  subject: string;
  body: string;
  /** The same email with its layout. */
  html?: string;
  senderName?: string;
  replyTo?: string;
};
export type TransportResult = {
  status: ReminderAttemptStatus;
  providerId?: string;
  errorCode?: string;
};
export interface ReminderTransport {
  name: string;
  send(message: TransportMessage): Promise<TransportResult>;
  reconcile?(providerId: string): Promise<TransportResult>;
}

export const twilioStatus = (status: string): ReminderAttemptStatus => {
  if (status === 'delivered' || status === 'read') return 'DELIVERED';
  if (['failed', 'undelivered', 'canceled'].includes(status)) return 'FAILED';
  return ['accepted', 'scheduled', 'queued', 'sending', 'sent'].includes(status)
    ? 'ACCEPTED'
    : 'UNCERTAIN';
};

/** Codes of a connection that was never made; after them, nothing can have been sent. */
const NO_CONNECTION = ['CONNECT_TIMEOUT', 'GREETING_TIMEOUT', 'UPGRADE_TIMEOUT'];

/**
 * What the lasting refusal of a recipient is about. Many servers only look at the sender once they
 * hear who the email is for: 5.7 says that this sender may not, 5.1.7 and 5.1.8 that their address
 * is wrong. 5.3 to 5.5 are troubles of the server itself.
 */
function refusedRecipient(response = ''): string {
  const code = /(?:^\d{3}[ -]|#)5\.(\d{1,3}\.\d{1,3})\b/.exec(response)?.[1];
  const words = response.replace(/\S*@\S*/g, '');
  if (code ? /^(7\.|1\.[78]$)/.test(code) : /relay|sender/i.test(words)) return 'SMTP_SENDER';
  return code && /^[345]\./.test(code) ? 'SMTP_ERROR' : 'SMTP_RECIPIENT';
}

/** Where sending stopped, and whether the email can have left all the same. */
function smtpFailure(e: unknown): TransportResult {
  const error = e as {
    code?: string;
    /** What the system called it, behind the mail library's own `code`. */
    originalCode?: string;
    syscall?: string;
    command?: string;
    responseCode?: number;
    /** What the mail server answered, with the detailed code most servers add. */
    response?: string;
  };
  const failed = (errorCode: string) => ({ status: 'FAILED' as const, errorCode });
  const cause = error.originalCode ?? '';
  const answer = error.responseCode ?? 0;
  if (error.code === 'ETLS' || /CERT|SIGNATURE|^ERR_(SSL|TLS)/.test(cause))
    return failed('SMTP_SECURITY');
  // "Not now" is about nobody's address or password: the same email can go out in an hour.
  if (answer >= 400 && answer < 500) return failed('SMTP_ERROR');
  if (error.code === 'EAUTH') return failed('SMTP_SIGN_IN');
  if (error.code === 'EDNS' || error.syscall === 'connect' || NO_CONNECTION.includes(cause))
    return failed('SMTP_UNREACHABLE');
  if (error.command === 'MAIL FROM') return failed('SMTP_SENDER');
  if (error.command === 'RCPT TO') return failed(refusedRecipient(error.response));
  if (error.code === 'ECONNECTION' || answer >= 500) return failed('SMTP_ERROR');
  return { status: 'UNCERTAIN', errorCode: 'SMTP_ERROR' };
}

export class SmtpReminderTransport implements ReminderTransport {
  readonly name = 'smtp';
  constructor(
    private readonly smtp: Pick<Transporter, 'sendMail'>,
    private readonly from: string,
  ) {}
  async send(message: TransportMessage): Promise<TransportResult> {
    try {
      const result = await this.smtp.sendMail({
        from: message.senderName ? { name: message.senderName, address: this.from } : this.from,
        ...(message.replyTo ? { replyTo: message.replyTo } : {}),
        to: message.recipient,
        subject: message.subject,
        text: message.body,
        ...(message.html ? { html: message.html } : {}),
        messageId: `<reminder-${message.id}@${this.from.split('@')[1]}>`,
        disableFileAccess: true,
        disableUrlAccess: true,
      });
      return result.accepted?.length
        ? { status: 'ACCEPTED', providerId: result.messageId }
        : { status: 'FAILED', errorCode: 'SMTP_REJECTED' };
    } catch (e) {
      return smtpFailure(e);
    }
  }
}

type TwilioClient = ReturnType<typeof twilio>;
export class TwilioReminderTransport implements ReminderTransport {
  readonly name = 'twilio';
  constructor(
    private readonly client: Pick<TwilioClient, 'messages'>,
    private readonly from: string,
    private readonly callback: string,
  ) {}
  async send(message: TransportMessage): Promise<TransportResult> {
    const callback = new URL(this.callback);
    callback.searchParams.set('attemptId', message.id);
    try {
      const result = await this.client.messages.create({
        to: message.recipient,
        from: this.from,
        body: message.body,
        statusCallback: callback.toString(),
      });
      if (!/^SM[0-9a-f]{32}$/i.test(result.sid ?? ''))
        return { status: 'UNCERTAIN', errorCode: 'INVALID_PROVIDER_RESPONSE' };
      return { status: twilioStatus(result.status), providerId: result.sid };
    } catch (e) {
      const error = e as { status?: number; code?: number };
      return {
        status:
          error.status && error.status >= 400 && error.status < 500 && error.status !== 408
            ? 'FAILED'
            : 'UNCERTAIN',
        errorCode: error.code === 21610 ? 'SMS_OPTED_OUT' : 'TWILIO_ERROR',
      };
    }
  }
  async reconcile(providerId: string): Promise<TransportResult> {
    const message = await this.client.messages(providerId).fetch();
    return { status: twilioStatus(message.status), providerId: message.sid };
  }
}

export function callbackUrl(env: Record<string, string | undefined> = process.env) {
  const value = env.REMINDERS_TWILIO_CALLBACK_URL;
  if (!value) throw new ReminderError('TRANSPORT_UNCONFIGURED', 503);
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.search || url.hash || url.username || url.password)
    throw new ReminderError('TRANSPORT_UNCONFIGURED', 503);
  return url.toString();
}

type Environment = Record<string, string | undefined>;

/** A setting of the one mail server or phone number that a prefix stands for. */
const setting = (env: Environment, prefix: string) => (key: string) => {
  const value = env[`${prefix}_${key}`];
  if (!value) throw new ReminderError('TRANSPORT_UNCONFIGURED', 503);
  return value;
};

function mailServer(env: Environment, prefix: string): ReminderTransport {
  const get = setting(env, prefix);
  const from = get('SMTP_FROM');
  const port = Number(get('SMTP_PORT'));
  if (!validEmail(from) || ![465, 587].includes(port))
    throw new ReminderError('TRANSPORT_UNCONFIGURED', 503);
  return new SmtpReminderTransport(
    nodemailer.createTransport({
      host: get('SMTP_HOST'),
      port,
      secure: port === 465,
      requireTLS: true,
      auth: { user: get('SMTP_USER'), pass: get('SMTP_PASSWORD') },
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
    }),
    from,
  );
}

const mock: ReminderTransport = {
  name: 'mock',
  send: async () => ({ status: 'MOCK_RECORDED' }),
};

/** The mail server set up for everybody, for an email that comes from no landlord. */
export function sharedMail(env: Environment = process.env): ReminderTransport {
  if (isSandboxEnabled(env)) return mock;
  if (env.REMINDERS_LIVE_ENABLED !== 'true') throw new ReminderError('TRANSPORT_UNCONFIGURED', 503);
  return mailServer(env, 'ROCKETRENTAL');
}

/**
 * The same, for what shows whose an email is: a landlord could read it in a mail server of their own.
 * Null where none is set up for everybody.
 */
export function neutralMail(env: Environment = process.env): ReminderTransport | null {
  try {
    return sharedMail(env);
  } catch (error) {
    if (error instanceof ReminderError) return null;
    throw error;
  }
}

/** Connection metadata selects the provider; secrets are read only from the server environment. */
export async function reminderTransport(
  organizationId: string,
  channel: Channel,
  client: PrismaClient,
  env: Environment = process.env,
): Promise<ReminderTransport> {
  const rows = await client.providerConnection.findMany({
    where: { organizationId, kind: channel },
  });
  const connected = rows.filter((r) => r.provider !== 'settings' && r.status === 'CONNECTED');
  if (isSandboxEnabled(env)) {
    if (connected.some((r) => r.provider !== 'mock'))
      throw new ReminderError('SANDBOX_LIVE_PROVIDER_BLOCKED', 503);
    return mock;
  }
  const provider = channel === 'EMAIL' ? 'smtp' : 'twilio';
  if (env.REMINDERS_LIVE_ENABLED !== 'true') throw new ReminderError('TRANSPORT_UNCONFIGURED', 503);
  // An organization without a mail server of its own uses the one set up for everybody.
  if (channel === 'EMAIL' && !connected.length) return sharedMail(env);
  if (connected.length !== 1 || connected[0].provider !== provider)
    throw new ReminderError('TRANSPORT_UNCONFIGURED', 503);
  const prefix = (connected[0].settings as Record<string, unknown> | null)?.credentialPrefix;
  if (typeof prefix !== 'string' || !/^RR_REMINDER_[A-Z0-9_]+$/.test(prefix))
    throw new ReminderError('TRANSPORT_UNCONFIGURED', 503);
  if (channel === 'EMAIL') return mailServer(env, prefix);
  const get = setting(env, prefix);
  const accountSid = get('TWILIO_ACCOUNT_SID');
  const from = get('TWILIO_FROM');
  if (!/^AC[0-9a-f]{32}$/i.test(accountSid) || !validPhone(from))
    throw new ReminderError('TRANSPORT_UNCONFIGURED', 503);
  return new TwilioReminderTransport(
    twilio(accountSid, get('TWILIO_AUTH_TOKEN'), { timeout: 20_000, autoRetry: false }),
    from,
    callbackUrl(env),
  );
}

export async function boundedSend(
  transport: ReminderTransport,
  message: TransportMessage,
  timeoutMs = 25_000,
): Promise<TransportResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      transport.send(message),
      new Promise<TransportResult>((resolve) => {
        timer = setTimeout(
          () => resolve({ status: 'UNCERTAIN', errorCode: 'PROVIDER_TIMEOUT' }),
          timeoutMs,
        );
      }),
    ]);
  } catch {
    return { status: 'UNCERTAIN', errorCode: 'PROVIDER_ERROR' };
  } finally {
    clearTimeout(timer);
  }
}
