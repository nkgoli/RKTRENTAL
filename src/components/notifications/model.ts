import { whyFailed } from '@/lib/mail/status';

export type Channel = 'EMAIL' | 'SMS';
export type Recipient = { tenantId: string; recipient: string; subject: string; body: string };
export type ReminderSnapshot = {
  transport?: string;
  asOf: string;
  amountCents: number;
  pendingCents: number;
  charges: { id?: string; kind: string; dueDate: string; outstandingCents: number }[];
  recipients: Recipient[];
  excluded: { tenantId: string; reason: string }[];
};
export type LeaseChoice = {
  id: string;
  label: string;
  tenants: { id: string; name: string }[];
  EMAIL: ReminderSnapshot;
  SMS: ReminderSnapshot;
};
export type ChannelState = {
  mode: 'sandbox' | 'live' | 'unavailable';
  message: string;
  /** What `message` is about, for a channel that is unavailable. */
  code?: string;
};
export type Channels = Record<Channel, ChannelState>;
export type Preview = {
  id: string;
  channel: Channel;
  createdAt: string;
  expiresAt: string;
  dispatchedAt?: string | null;
  snapshot: ReminderSnapshot;
  attempts?: Attempt[];
};
export type Attempt = {
  id: string;
  tenantId: string;
  recipient: string;
  subject: string;
  body: string;
  status: string;
  provider: string;
  providerId?: string | null;
  createdAt: string;
  updatedAt: string;
  deliveredAt?: string | null;
  errorCode?: string | null;
};
export type Draft = { recipients: { tenantId: string; subject: string; body: string }[] };
export type Result<T> = { ok: true; value: T } | { ok: false; error: string };
export const money = (cents: number) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100);
export const statusLabels: Record<string, string> = {
  READY: 'Sending',
  SENDING: 'Sending',
  MOCK_RECORDED: 'Recorded, not sent',
  ACCEPTED: 'Sent',
  DELIVERED: 'Delivered',
  FAILED: 'Failed',
  UNCERTAIN: 'Unconfirmed',
  CANCELLED: 'Not sent',
};

/** Asked before anything goes out: somebody got one lately, or may have. */
export const ASKED = ['REMINDER_ALREADY_DISPATCHED', 'REMINDER_UNCONFIRMED'];
/** Refused before anything goes out. After any other answer it may have been sent. */
export const NOT_SENT = [
  'STALE_PREVIEW',
  'TRANSPORT_UNCONFIGURED',
  'SANDBOX_LIVE_PROVIDER_BLOCKED',
  'UNRESOLVED_DISPATCH',
  'REMINDER_LIMIT',
];
const MESSAGES: Record<string, string> = {
  AUTH_REQUIRED: 'Your session has ended. Sign in again.',
  MANAGER_REQUIRED: 'Your login can’t send reminders.',
  TRANSPORT_UNCONFIGURED: 'This channel isn’t set up yet.',
  SANDBOX_LIVE_PROVIDER_BLOCKED: 'Test mode can’t use a real mail server or phone number.',
  NOT_OVERDUE: 'This lease no longer has an overdue balance.',
  NO_ELIGIBLE_RECIPIENTS: 'None of the tenants can be reached this way.',
  RECIPIENT_NOT_ELIGIBLE: 'Somebody you chose can no longer be reached this way.',
  INVALID_REQUEST: 'Enter a subject and a message.',
  STALE_PREVIEW: 'The balance or a contact has changed. Read it again before you send it.',
  UNRESOLVED_DISPATCH: 'The last reminder is still being sent. Try again in a minute.',
  REMINDER_ALREADY_DISPATCHED: 'The last reminder is less than 12 hours old.',
  REMINDER_UNCONFIRMED: 'The last reminder may have arrived.',
  REMINDER_LIMIT: 'Sent 10 times today. Try again tomorrow.',
  MANUAL_RECONCILIATION_REQUIRED: 'There is no way to tell whether it arrived.',
  RECONCILIATION_UNAVAILABLE: 'The text service didn’t answer. Try again later.',
};
export const errorMessage = (code?: string) =>
  MESSAGES[code ?? ''] ?? 'That did not work. Try again.';

const REASONS: Record<string, string> = {
  SMS_OPTED_OUT: 'They turned texts off.',
  TWILIO_ERROR: 'The text service refused it.',
  STALE_PREVIEW_OR_TRANSPORT: 'The balance or a contact changed at that moment.',
};
/** Why somebody didn't get one, where that is known. */
export const reasonOf = (errorCode?: string | null): string | undefined =>
  whyFailed(errorCode) ?? REASONS[errorCode ?? ''];

export type Trouble = {
  tenantId: string;
  text: string;
  /** It may have arrived all the same. */
  unsure: boolean;
};
/** Who didn't get it, or may not have. */
export const troublesOf = (
  attempts: readonly Attempt[],
  nameOf: (tenantId: string) => string,
): Trouble[] =>
  attempts.flatMap(({ tenantId, status, errorCode }) => {
    const to = `The reminder to ${nameOf(tenantId)}`;
    const said = (text: string) => [text, reasonOf(errorCode)].filter(Boolean).join(' ');
    if (status === 'UNCERTAIN')
      return { tenantId, text: `${to} may not have arrived.`, unsure: true };
    if (status === 'FAILED') return { tenantId, text: said(`${to} failed.`), unsure: false };
    if (status === 'CANCELLED')
      return { tenantId, text: said(`${to} was not sent.`), unsure: false };
    return [];
  });
