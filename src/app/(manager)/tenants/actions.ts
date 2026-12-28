'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requireArea } from '@/lib/auth/access';
import { inviteTenant } from '@/lib/auth/accounts';
import { may } from '@/lib/auth/areas';
import { inviteResult } from '@/lib/auth/invite-result';
import { sendAutopayMails } from '@/lib/autopay/mail';
import { sendAfterwards } from '@/lib/mail/news';
import type { InviteResult } from '@/lib/mail/status';
import { tenantReturnHref } from './navigation';
import { turnOffLogin } from '@/lib/tenants/login';
import { mergeChoices, mergeTenant, type MergeChoices, type Merged } from '@/lib/tenants/merge';
import { deleteTenant, loadTenantRemoval, type TenantRemoval } from '@/lib/tenants/removal';
import {
  moveInTenant,
  addTenantNote,
  changeTenantNote,
  deleteTenantNote,
  moveOutTenant,
  TenantServiceError,
  updateTenant,
} from '@/lib/tenants/service';
import {
  parseIsoDate,
  parseNoteInput,
  parseTenantInput,
  type FieldErrors,
} from '@/lib/tenants/validation';

export type FormState = { errors: FieldErrors; message?: string; values?: Record<string, string> };

function values(formData: FormData): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of formData.entries()) if (typeof value === 'string') out[key] = value;
  return out;
}

function failure(error: unknown, formData: FormData): FormState {
  if (error instanceof TenantServiceError) {
    return { errors: error.errors, message: error.message, values: values(formData) };
  }
  throw error;
}

/**
 * Route-local document navigation that completes tenant action redirects in production.
 * The result route returns a non-Flight response so the action router falls back to a
 * normal document navigation instead of applying a redirected Flight tree.
 */
function resultHref(
  tenantId: string,
  returnTo: string,
  options: { error?: string; note?: boolean; notice?: string } = {},
) {
  const query = new URLSearchParams({ tenantId, returnTo });
  if (options.error) query.set('error', options.error);
  if (options.note) query.set('note', '1');
  if (options.notice) query.set('notice', options.notice);
  return `/tenants/result?${query}`;
}

export async function updateTenantAction(
  tenantId: string,
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const session = await requireArea('LEASING');
  const parsed = parseTenantInput(formData);
  if (!parsed.ok) return { errors: parsed.errors, values: values(formData) };

  try {
    await updateTenant(session.organizationId, tenantId, parsed.data);
  } catch (error) {
    return failure(error, formData);
  }
  revalidatePath('/tenants');
  redirect(resultHref(tenantId, tenantReturnHref(formData.get('returnTo')), { notice: 'updated' }));
}

export async function addNoteAction(
  tenantId: string,
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const session = await requireArea('LEASING');
  const parsed = parseNoteInput(formData);
  if (!parsed.ok) return { errors: parsed.errors, values: values(formData) };
  try {
    await addTenantNote(session.organizationId, tenantId, session.name, parsed.data.body);
  } catch (error) {
    return failure(error, formData);
  }
  revalidatePath(`/tenants/${tenantId}`);
  redirect(resultHref(tenantId, tenantReturnHref(formData.get('returnTo')), { note: true }));
}

/** Why something about a note didn't work, or null. */
async function refused(change: Promise<void>): Promise<string | null> {
  try {
    await change;
    return null;
  } catch (error) {
    if (!(error instanceof TenantServiceError)) throw error;
    return error.message;
  }
}

/** Puts a note right. */
export async function saveNoteAction(
  tenantId: string,
  id: string,
  data: FormData,
): Promise<{ saved: true } | { problems: { body?: string }; message?: string }> {
  const { organizationId } = await requireArea('LEASING');
  const parsed = parseNoteInput(data);
  if (!parsed.ok) return { problems: parsed.errors };
  const note = { id: String(id), tenantId: String(tenantId) };
  const message = await refused(changeTenantNote(organizationId, note, parsed.data.body));
  return message ? { problems: {}, message } : { saved: true };
}

export async function deleteNoteAction(
  tenantId: string,
  id: string,
): Promise<{ message?: string }> {
  const { organizationId } = await requireArea('LEASING');
  const note = { id: String(id), tenantId: String(tenantId) };
  return { message: (await refused(deleteTenantNote(organizationId, note))) ?? undefined };
}

/**
 * Turns off a tenant's login, or withdraws the invite to one. Where that ends their autopay, they get
 * an email. It is fine if they had none by now.
 */
export async function turnOffLoginAction(tenantId: string): Promise<{ saved: true }> {
  const session = await requireArea('LEASING');
  const off = await turnOffLogin(session, String(tenantId));
  for (const autopayId of off?.autopays ?? [])
    sendAfterwards(
      session,
      'Autopay email',
      (organizationId, channel) => sendAutopayMails(organizationId, channel, { autopayId }),
      { atOnce: true },
    );
  return { saved: true };
}

/** Whether a tenant can be deleted, and what is deleted with them. Null if they are gone. */
export async function loadTenantRemovalAction(id: string): Promise<TenantRemoval | null> {
  const session = await requireArea('LEASING');
  return loadTenantRemoval(session.organizationId, String(id), { money: may(session, 'MONEY') });
}

/** Deletes a tenant added by mistake. `named`: what the question said is deleted with them. */
export async function deleteTenantAction(
  id: string,
  named: string[],
): Promise<{ deleted: true } | { removal: TenantRemoval } | null> {
  const session = await requireArea('LEASING');
  return deleteTenant(
    session.organizationId,
    String(id),
    Array.isArray(named) ? named.map(String) : [],
    { money: may(session, 'MONEY') },
  );
}

/** Whom a tenant can be merged with. Null if they are gone. */
export async function loadMergeChoicesAction(id: string): Promise<MergeChoices | null> {
  const { organizationId } = await requireArea('LEASING');
  return mergeChoices(organizationId, String(id));
}

/** Makes one tenant of somebody who was added twice. */
export async function mergeTenantAction(id: string, data: FormData): Promise<Merged> {
  const session = await requireArea('LEASING');
  return mergeTenant(session, String(id), String(data.get('into') ?? ''), {
    money: may(session, 'MONEY'),
  });
}

/** Emails a tenant the link to choose a password. `move` gives them a login with a new email. */
export async function inviteTenantAction(tenantId: string, move = false): Promise<InviteResult> {
  const session = await requireArea('LEASING');
  return inviteResult(session, (channel) =>
    inviteTenant(session, String(tenantId), channel, { move: move === true }),
  );
}

async function leaseAction(
  tenantId: string,
  formData: FormData,
  run: (organizationId: string, leaseId: string, actorName: string) => Promise<void>,
) {
  const session = await requireArea('LEASING');
  const leaseId = String(formData.get('leaseId') ?? '');
  let message: string | undefined;
  try {
    await run(session.organizationId, leaseId, session.name);
  } catch (error) {
    if (!(error instanceof TenantServiceError)) throw error;
    message = error.message;
  }
  revalidatePath('/tenants');
  revalidatePath(`/tenants/${tenantId}`);
  redirect(
    resultHref(tenantId, tenantReturnHref(formData.get('returnTo')), {
      error: message,
      notice: message ? undefined : 'lease-updated',
    }),
  );
}

export async function moveInAction(tenantId: string, formData: FormData): Promise<void> {
  await leaseAction(tenantId, formData, (org, leaseId) => moveInTenant(org, tenantId, leaseId));
}

export async function moveOutAction(tenantId: string, formData: FormData): Promise<void> {
  await leaseAction(tenantId, formData, async (org, leaseId, actorName) => {
    const day = formData.get('left');
    const left = day === null ? undefined : parseIsoDate(String(day));
    if (left === null) throw new TenantServiceError('Enter the day they moved out.');
    await moveOutTenant(org, tenantId, leaseId, undefined, undefined, left, actorName);
  });
}
