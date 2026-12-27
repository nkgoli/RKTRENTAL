import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { z } from '@/lib/zod';
import { parseLeaseDate, parseMoney } from '@/lib/leases/core';
import { validEmail } from '@/lib/notifications/reminder-content';
import { isSandboxEnabled } from '@/lib/providers/sandbox';
import { validPhone } from '@/lib/tenants/validation';

export class InvitationError extends Error {
  constructor(
    message: string,
    public readonly status = 400,
    /** The field of the application that it is about. */
    public readonly field?: string,
  ) {
    super(message);
  }
}
export const fullName = z
  .string()
  .trim()
  .min(2, 'Enter your full name.')
  .max(120)
  .refine((v) => !/[\u0000-\u001f\u007f]/.test(v));
export const createInvitationInput = z
  .object({
    fullName,
    email: z.string().trim().toLowerCase().refine(validEmail, 'Enter one valid email address.'),
    propertyId: z.string().min(1).max(100),
    unitId: z.string().min(1).max(100),
    requestKey: z.string().uuid(),
  })
  .strict();
export const managerInvitationInput = z
  .object({
    intent: z.enum(['send', 'renew']),
    generation: z.number().int().positive(),
    requestKey: z.string().uuid(),
  })
  .strict();
export const applicantInput = z
  .object({
    token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    fullName,
    // A draft can leave these out. They are checked once the application is submitted.
    phone: z.string().trim().max(40).default(''),
    monthlyIncome: z.string().trim().max(20).default(''),
    moveInDate: z.string().trim().max(10).default(''),
    intent: z.enum(['save', 'submit']),
    confirmed: z.boolean(),
  })
  .strict();
export type ApplicantFacts = Pick<
  z.infer<typeof applicantInput>,
  'phone' | 'monthlyIncome' | 'moveInDate'
>;
/** What an applicant has told about themselves, as it is kept with their application. */
export function applicantFacts({ phone, monthlyIncome, moveInDate }: ApplicantFacts) {
  const income = parseMoney(monthlyIncome);
  const moveIn = parseLeaseDate(moveInDate);
  const wrong = (field: keyof ApplicantFacts, message: string) =>
    new InvitationError(message, 400, field);
  // From the top of the form to its end.
  if (!phone || !validPhone(phone)) throw wrong('phone', 'Enter a phone number.');
  if (!moveIn) throw wrong('moveInDate', 'Choose a day.');
  if (!income) throw wrong('monthlyIncome', 'Enter an amount, for example 5200.');
  return { phone, monthlyIncome: income, moveInDate: moveIn };
}
export type InvitationEnvironment = Record<string, string | undefined>;
/** Whom an invitation comes from: one of the landlord's managers, or the page of the home. */
export type InvitedBy = { organizationId: string; createdBy: string };
/** They asked for the link themselves, on the page of the home. */
export const FROM_LISTING = 'listing';
export const INVITATION_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;
const NO_LINKS = 'Links to apply aren’t set up on this server.';
/** Where the links lead. A sandbox without the setting has them open on its own computer. */
export function invitationOrigin(env: InvitationEnvironment = process.env) {
  const sandbox = isSandboxEnabled(env);
  try {
    const url = new URL(
      env.APPLICATIONS_PUBLIC_ORIGIN ||
        (sandbox ? env.ROCKETRENTAL_APP_URL || `http://localhost:${env.PORT || 3000}` : ''),
    );
    const local = sandbox && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (
      (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) ||
      url.username ||
      url.password ||
      url.pathname !== '/' ||
      url.search ||
      url.hash
    )
      throw new Error();
    return url.origin;
  } catch {
    throw new InvitationError(NO_LINKS, 503);
  }
}
/** The key that the links are kept with. In a sandbox one made from the app's own secret will do. */
function key(env: InvitationEnvironment) {
  const own = env.APPLICATIONS_INVITATION_SECRET;
  const secret = own || (isSandboxEnabled(env) ? env.ROCKETRENTAL_AUTH_SECRET : '');
  if (!secret || secret.length < 32) throw new InvitationError(NO_LINKS, 503);
  return createHash('sha256')
    .update(own ? '' : 'application-links\0')
    .update(secret)
    .digest();
}
export function tokenHash(token: string) {
  return createHash('sha256').update(token).digest('hex');
}
export function createInvitationToken(env: InvitationEnvironment = process.env) {
  const secret = key(env);
  const token = randomBytes(32).toString('base64url');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', secret, iv);
  const encrypted = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return {
    tokenHash: tokenHash(token),
    tokenCipher: [iv, cipher.getAuthTag(), encrypted].map((v) => v.toString('base64url')).join('.'),
  };
}
export function invitationLink(tokenCipher: string, env: InvitationEnvironment = process.env) {
  const [iv, tag, encrypted] = tokenCipher.split('.').map((v) => Buffer.from(v, 'base64url'));
  try {
    const decipher = createDecipheriv('aes-256-gcm', key(env), iv);
    decipher.setAuthTag(tag);
    const token = Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
    return `${invitationOrigin(env)}/apply/${token}`;
  } catch (error) {
    if (error instanceof InvitationError) throw error;
    throw new InvitationError(
      'This link cannot be recovered with the current invitation key. Restore the configured key.',
      503,
    );
  }
}
export const deliveryLabels: Record<string, string> = {
  SENDING: 'Email dispatch started · outcome pending',
  MOCK_RECORDED: 'Sandbox recorded · no email sent',
  ACCEPTED: 'Email accepted by provider · delivery unconfirmed',
  FAILED: 'Email failed · retry available',
  UNCONFIGURED: 'Email unavailable · link can be copied',
  UNCERTAIN: 'Email outcome unknown · automatic retry blocked',
};
export function invitationStatus(
  row: { submittedAt: Date | null; expiresAt: Date; draftSavedAt: Date | null },
  now = new Date(),
) {
  return row.submittedAt
    ? 'Submitted'
    : row.expiresAt <= now
      ? 'Expired'
      : row.draftSavedAt
        ? 'Draft saved'
        : 'Awaiting applicant';
}
