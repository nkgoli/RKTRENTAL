'use server';

import { refresh } from 'next/cache';
import { z } from '@/lib/zod';
import { requireArea } from '@/lib/auth/access';
import { may } from '@/lib/auth/areas';
import { getSession } from '@/lib/auth/server-session';
import { setReminders } from '@/lib/notifications/preference';
import { PaymentReminders } from '@/lib/notifications/reminders';
import { ReminderError } from '@/lib/notifications/reminder-transport';
import { reminderReviewInput } from '@/lib/notifications/reminder-content';
import type {
  Channel,
  Channels,
  Draft,
  LeaseChoice,
  Preview,
  Result,
} from '@/components/notifications/model';
import { loadReminderChannels, loadReminderChoices } from '@/components/notifications/server';

const id = z.string().min(1).max(100);
async function requireReminderActor() {
  const actor = await getSession();
  if (!actor) throw new ReminderError('AUTH_REQUIRED', 401);
  if (!may(actor, 'MONEY')) throw new ReminderError('MANAGER_REQUIRED', 403);
  return actor;
}
async function result<T>(work: () => Promise<unknown>): Promise<Result<T>> {
  try {
    // Prisma JSON and timestamps cross the action boundary as a plain immutable snapshot.
    return { ok: true, value: JSON.parse(JSON.stringify(await work())) as T };
  } catch (e) {
    return {
      ok: false,
      error:
        e instanceof ReminderError
          ? e.code
          : e instanceof z.ZodError
            ? 'INVALID_REQUEST'
            : 'REMINDER_SERVICE_UNAVAILABLE',
    };
  }
}

/** What a reminder about one lease would say, to whom, and over which channels it can go. */
export async function openReminder(
  leaseId: string,
): Promise<Result<{ lease: LeaseChoice; channels: Channels }>> {
  return result(async () => {
    const { organizationId } = await requireReminderActor();
    const [choices, channels] = await Promise.all([
      loadReminderChoices(organizationId, {}, id.parse(leaseId)),
      loadReminderChannels(organizationId),
    ]);
    const lease = choices.find((choice) => choice.id === leaseId);
    if (!lease) throw new ReminderError('LEASE_NOT_FOUND', 404);
    return { lease, channels };
  });
}

export async function previewReminder(
  leaseId: string,
  channel: Channel,
  draft: Draft,
): Promise<Result<Preview>> {
  return result(async () => {
    const actor = await requireReminderActor();
    id.parse(leaseId);
    z.enum(['EMAIL', 'SMS']).parse(channel);
    const edit = reminderReviewInput.parse(draft);
    return new PaymentReminders().preview(actor, leaseId, channel, edit);
  });
}

/** `again`: also to somebody who got one a few hours ago, or may have. */
export async function dispatchReminder(
  previewId: string,
  key: string,
  again = false,
): Promise<Result<Preview>> {
  return result(async () =>
    new PaymentReminders().dispatch(
      await requireReminderActor(),
      id.parse(previewId),
      z.string().uuid().parse(key),
      again === true,
    ),
  );
}

export async function reminderHistory(leaseId: string): Promise<Result<Preview[]>> {
  return result(async () =>
    new PaymentReminders().history(await requireReminderActor(), id.parse(leaseId)),
  );
}

/** Whether a tenant is reminded of rent by email, or by text. */
export async function setRemindersAction(
  tenantId: string,
  channel: Channel,
  on: boolean,
): Promise<{ problem?: string }> {
  const { organizationId } = await requireArea('MONEY');
  const way = channel === 'SMS' ? 'SMS' : 'EMAIL';
  if (!(await setReminders(organizationId, String(tenantId), way, on === true)))
    return { problem: 'This tenant was deleted.' };
  refresh();
  return {};
}

export async function reconcileReminder(attemptId: string): Promise<Result<unknown>> {
  return result(async () =>
    new PaymentReminders().reconcile(await requireReminderActor(), id.parse(attemptId)),
  );
}
