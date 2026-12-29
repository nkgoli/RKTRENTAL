import { createHash } from 'node:crypto';
import type { agreementText } from '@/lib/leases/core';
import {
  computeBalance,
  dueBy,
  isOverdue,
  owedCharges,
  readSteps,
  startOfUtcDay,
  toCents,
} from '@/lib/ledger/core';
import type { Prisma } from '@prisma/client';
import { homeName } from '@/lib/homes/plan';
import { textTo } from '@/lib/phone';
import { overdueReminderMessage } from './messages';
import { z } from '@/lib/zod';

/** What a reminder says about a lease, and to whom, besides its charges and payments. */
export const reminderAbout = {
  unit: { include: { property: { include: { organization: { select: { name: true } } } } } },
  tenants: { include: { tenant: { include: { user: true } } } },
} as const satisfies Prisma.LeaseInclude;
export type ReminderLease = Prisma.LeaseGetPayload<{
  omit: typeof agreementText;
  include: typeof reminderAbout & { charges: true; payments: true };
}>;
export type Channel = 'EMAIL' | 'SMS';
export function validEmail(value: string) {
  const [local, domain, extra] = value.split('@');
  return (
    value.length <= 254 &&
    extra === undefined &&
    Boolean(local && domain) &&
    local.length <= 64 &&
    !local.startsWith('.') &&
    !local.endsWith('.') &&
    !local.includes('..') &&
    /^[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+$/i.test(local) &&
    /^(?:[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?\.)+[A-Z]{2,63}$/i.test(domain)
  );
}
export const validPhone = (v: string) => /^\+[1-9]\d{7,14}$/.test(v);
export const hash = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex');

/** IDs select existing eligible contacts; addresses and ledger values are never client input. */
export const reminderReviewInput = z
  .object({
    recipients: z
      .array(
        z
          .object({
            tenantId: z.string().min(1).max(100),
            subject: z
              .string()
              .trim()
              .min(1)
              .max(200)
              .refine((s) => !/[\r\n\u0000]/.test(s)),
            body: z
              .string()
              .trim()
              .min(1)
              .max(2000)
              .refine((s) => !/\u0000/.test(s)),
          })
          .strict(),
      )
      .min(1)
      .max(30)
      .refine((rows) => new Set(rows.map((r) => r.tenantId)).size === rows.length),
  })
  .strict();
export type ReminderReview = z.infer<typeof reminderReviewInput>;

// JSONB may reorder keys; audit comparisons must not depend on object insertion order.
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object')
    return `{${Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`)
      .join(',')}}`;
  return JSON.stringify(value);
}

type Content = ReturnType<typeof reminderContent>;

export function applyReminderReview(base: Content, review: ReminderReview, transport: string) {
  const recipients = [...review.recipients]
    .sort((a, b) => a.tenantId.localeCompare(b.tenantId))
    .map((edit) => {
      const eligible = base.snapshot.recipients.find((r) => r.tenantId === edit.tenantId);
      return eligible ? { ...eligible, subject: edit.subject, body: edit.body } : null;
    });
  if (recipients.some((r) => r === null)) return null;
  const snapshot = {
    ...base.snapshot,
    reviewVersion: 1,
    transport,
    recipients: recipients.filter((r) => r !== null),
  };
  return { snapshot, fingerprint: hash([base.fingerprint, canonical(snapshot)]) };
}

/** Rebuild against fresh eligibility and compare the entire stored, reviewed audit snapshot. */
export function restoreReminderReview(base: Content, stored: unknown) {
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return null;
  const snapshot = stored as Record<string, unknown>;
  if (snapshot.reviewVersion === undefined)
    return canonical(stored) === canonical(base.snapshot) ? base : null;
  if (
    snapshot.reviewVersion !== 1 ||
    typeof snapshot.transport !== 'string' ||
    !Array.isArray(snapshot.recipients)
  )
    return null;
  const review = reminderReviewInput.safeParse({
    recipients: snapshot.recipients.map((r) => {
      if (!r || typeof r !== 'object') return null;
      return { tenantId: r.tenantId, subject: r.subject, body: r.body };
    }),
  });
  if (!review.success) return null;
  const rebuilt = applyReminderReview(base, review.data, snapshot.transport);
  return rebuilt && canonical(rebuilt.snapshot) === canonical(stored) ? rebuilt : null;
}

export function reminderContent(lease: ReminderLease, channel: Channel, now: Date) {
  const today = startOfUtcDay(now);
  const payments = lease.payments.map((p) => ({ ...p, amountCents: toCents(p.amount) }));
  const charges = owedCharges(
    { ...lease, steps: readSteps(lease.rentSteps) },
    lease.charges.map((c) => ({ ...c, amountCents: toCents(c.amount) })),
    payments,
  );
  const balance = computeBalance(charges, payments, today);
  const overdue = balance.allocations.filter(
    ({ charge, outstandingCents }) =>
      outstandingCents > 0 && isOverdue(charge, lease.graceDays, today),
  );
  const amountCents = overdue.reduce((sum, a) => sum + a.outstandingCents, 0);
  const excluded: { tenantId: string; reason: string }[] = [];
  const blockedContacts = new Set<string>();
  const recipients = new Map<
    string,
    { tenantId: string; recipient: string; subject: string; body: string }
  >();
  // Nobody is written to about nothing.
  const tenants = amountCents > 0 ? [...lease.tenants] : [];
  for (const { tenant } of tenants.sort((a, b) => a.tenantId.localeCompare(b.tenantId))) {
    const phone = (tenant.phone || tenant.user?.phone || '').trim();
    const recipient =
      channel === 'EMAIL'
        ? (tenant.email || tenant.user?.email || '').trim().toLowerCase()
        : (textTo(phone) ?? phone);
    const optedIn =
      channel === 'EMAIL'
        ? tenant.emailRemindersEnabled && tenant.user?.emailNotificationsEnabled !== false
        : tenant.smsRemindersEnabled;
    const reason = !optedIn
      ? 'OPTED_OUT'
      : !(channel === 'EMAIL' ? validEmail(recipient) : validPhone(recipient))
        ? 'INVALID_CONTACT'
        : undefined;
    if (reason) {
      excluded.push({ tenantId: tenant.id, reason });
      if (!optedIn && recipient) blockedContacts.add(recipient);
      continue;
    }
    recipients.set(recipient, {
      tenantId: tenant.id,
      recipient,
      ...overdueReminderMessage({
        name: tenant.name,
        home: homeName(lease.unit),
        amountCents,
        pendingCents: balance.pendingCents,
        from: lease.unit.property.organization.name,
      }),
    });
  }
  for (const contact of blockedContacts) recipients.delete(contact);
  const snapshot = {
    kind: 'RENT_LATE',
    leaseId: lease.id,
    propertyId: lease.unit.propertyId,
    unitId: lease.unitId,
    channel,
    asOf: today.toISOString().slice(0, 10),
    amountCents,
    pendingCents: balance.pendingCents,
    charges: overdue.map(({ charge, outstandingCents }) => ({
      id: charge.id,
      kind: charge.kind,
      dueDate: dueBy(charge).toISOString().slice(0, 10),
      outstandingCents,
    })),
    recipients: [...recipients.values()],
    excluded,
  };
  // Bind all ledger and recipient state, even changes that leave the total unchanged.
  const fingerprint = hash({
    snapshot,
    status: lease.status,
    graceDays: lease.graceDays,
    contacts: lease.tenants
      .map(({ tenant: t }) => [
        t.id,
        t.updatedAt,
        t.user?.updatedAt,
        t.emailRemindersEnabled,
        t.smsRemindersEnabled,
        t.user?.emailNotificationsEnabled,
      ])
      .sort(),
    ledger: [
      ...lease.charges.map((c) => [
        ...[c.id, c.kind, c.amount.toString(), c.dueDate],
        ...(c.payBy ? [c.payBy] : []),
      ]),
      ...lease.payments.map((p) => [p.id, p.amount.toString(), p.status, p.paidAt]),
    ].sort(),
  });
  return { snapshot, fingerprint };
}
