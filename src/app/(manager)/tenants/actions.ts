'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requireArea } from '@/lib/auth/access';
import { inviteTenant } from '@/lib/auth/accounts';
import { inviteResult } from '@/lib/auth/invite-result';
import type { InviteResult } from '@/lib/mail/status';
import { tenantReturnHref } from './navigation';
import {
  moveInTenant,
  addTenantNote,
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
