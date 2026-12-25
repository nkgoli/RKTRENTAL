'use server';

import { requireManagerRole, requireManagerWriteRole } from '@/lib/auth/access';
import { tenantsWithTakenEmail } from '@/lib/auth/accounts';
import type { AuthSession } from '@/lib/auth/session';
import { emailSigners } from '@/lib/esign/notify';
import {
  getLeaseSignStatus,
  sendLeaseForSignature,
  sentCopyIsCurrent,
  signingProblem,
} from '@/lib/esign/service';
import { emailProblem, tenantProblem, type EmailedSigner } from '@/lib/esign/signers';
import { EsignError } from '@/lib/esign/types';
import { sessionChannel, type MailChannel } from '@/lib/mail/channel';
import {
  activateDraftLease,
  coerceDraft,
  saveLeaseDraft,
  type DraftSnapshot,
} from '@/lib/lease-create/drafts';
import { contentFromLease } from '@/lib/lease-create/template-content';
import {
  TemplateError,
  createTemplate,
  getTemplate,
  type TemplateSource,
} from '@/lib/lease-create/template-service';
import type { TemplateDefinition } from '@/lib/lease-create/templates';
import { STEP, type TenantOption } from '@/lib/lease-create/types';
import { LeaseServiceError } from '@/lib/leases/service';
import { createTenant, TenantServiceError } from '@/lib/tenants/service';
import { parseTenantInput, type FieldErrors } from '@/lib/tenants/validation';

type TemplateResult = { template: TemplateDefinition } | { error: string };

async function addTemplate(source: TemplateSource): Promise<TemplateResult> {
  const session = await requireManagerRole();
  try {
    const { id } = await createTemplate(session.organizationId, source, session.name);
    const template = await getTemplate(session.organizationId, id);
    return template ? { template } : { error: 'The new template could not be loaded.' };
  } catch (error) {
    if (error instanceof TemplateError) return { error: error.message };
    console.error(error);
    return { error: 'The template could not be saved.' };
  }
}

/** Keeps this lease's wording as a template of its own. */
export async function saveTemplateFromDraftAction(input: {
  name: string;
  draft: unknown;
}): Promise<TemplateResult> {
  const draft = coerceDraft(input.draft);
  if (!draft.template) return { error: 'Choose a template first.' };
  const content = contentFromLease(
    draft.template,
    draft.termOverrides,
    draft.placeholderValues,
    String(input.name ?? ''),
  );
  return addTemplate({ kind: 'content', content });
}

/** Adds a state's ready-made lease to the templates, to use it here. */
export const addStateTemplateAction = async (state: string): Promise<TemplateResult> =>
  addTemplate({ kind: 'state', state: String(state) });

/** Somebody who is going to be on the lease and never applied for the home. */
export async function newTenantAction(
  data: FormData,
): Promise<{ tenant: TenantOption } | { errors: FieldErrors }> {
  const session = await requireManagerWriteRole();
  const { organizationId } = session;
  const parsed = parseTenantInput(data);
  if (!parsed.ok) return { errors: parsed.errors };
  const { name, email } = parsed.data;
  try {
    const { tenantId: id } = await createTenant(organizationId, {
      ...parsed.data,
      unitId: null,
      moveInDate: null,
    });
    const [{ mode }, taken] = await Promise.all([
      sessionChannel(session),
      tenantsWithTakenEmail(organizationId),
    ]);
    const signing = { invites: mode !== 'off', taken: taken.has(id) };
    return {
      tenant: { id, name, email, problem: tenantProblem({ email }, organizationId, signing) },
    };
  } catch (error) {
    if (error instanceof TenantServiceError) return { errors: error.errors };
    throw error;
  }
}

export type SaveLeaseResult =
  | { ok: true; leaseId: string; savedAt: string }
  | { error: string; errors?: Record<string, string> }
  | { conflict: DraftSnapshot };

/** Saves the lease being written, as far as it goes. */
export async function saveLeaseDraftAction(input: {
  leaseId?: string | null;
  renewId?: string | null;
  step: number;
  furthestStep: number;
  draft: unknown;
  basedOn?: string | null;
}): Promise<SaveLeaseResult> {
  const session = await requireManagerRole();
  try {
    const result = await saveLeaseDraft(session.organizationId, {
      leaseId: input.leaseId || undefined,
      renewId: input.renewId || undefined,
      step: Number(input.step),
      furthestStep: Number(input.furthestStep),
      draft: coerceDraft(input.draft),
      basedOn: input.basedOn || undefined,
    });
    if (result.ok) return { ok: true, leaseId: result.leaseId, savedAt: result.savedAt };
    if ('theirs' in result) return { conflict: result.theirs };
    return { error: Object.values(result.errors)[0], errors: result.errors };
  } catch (error) {
    if (!(error instanceof LeaseServiceError)) throw error;
    return {
      error: error.message,
      ...(error.field ? { errors: { [error.field]: error.message } } : {}),
    };
  }
}

export type StartLeaseResult =
  | {
      ok: true;
      leaseId: string;
      sent: boolean;
      message?: string;
      /** Whom it was emailed to. Left out when email is not set up. */
      emailed?: EmailedSigner[];
    }
  | { ok: false; message: string; errors: Record<string, string> }
  | { conflict: DraftSnapshot };

const first = (errors: Record<string, string>) =>
  Object.values(errors)[0] ?? 'The lease could not be started.';

/** Sends the lease as it reads now, and emails everyone else who has to sign it. */
async function send(session: AuthSession, leaseId: string, channel: MailChannel) {
  const open = channel.mode !== 'off';
  await sendLeaseForSignature(session.organizationId, leaseId, undefined, {
    sentById: session.subjectId,
    invites: open,
  });
  if (!open) return {};
  try {
    return { emailed: await emailSigners(session, leaseId, channel) };
  } catch (error) {
    // The lease is out by now. Without a list, the screen says nobody was emailed.
    console.error(error);
    return {};
  }
}

/**
 * Starts the lease: it becomes active, its move-in charges are added and, unless `send` is false,
 * it goes out for signature. Nothing starts while someone who has to sign cannot.
 */
export async function startLeaseAction(input: {
  leaseId: string;
  draft: unknown;
  send: boolean;
  basedOn?: string | null;
}): Promise<StartLeaseResult> {
  const session = await requireManagerRole();
  const { organizationId } = session;
  const leaseId = String(input.leaseId ?? '');
  const refuse = (message: string, errors: Record<string, string> = {}) =>
    ({ ok: false, message, errors }) as const;
  try {
    const draft = coerceDraft(input.draft);
    const saved = await saveLeaseDraft(organizationId, {
      leaseId,
      step: STEP.review,
      draft,
      basedOn: input.basedOn || undefined,
    });
    if ('theirs' in saved) return { conflict: saved.theirs };
    if (!saved.ok) return refuse(first(saved.errors), saved.errors);
    const channel = await sessionChannel(session);
    if (input.send) {
      const problem = await signingProblem(organizationId, leaseId, undefined, {
        invites: channel.mode !== 'off',
      });
      if (problem) return refuse(problem.message, { signers: problem.message });
    }
    const started = await activateDraftLease(organizationId, leaseId, draft);
    if (!started.ok) return refuse(first(started.errors), started.errors);
    if (!input.send) return { ok: true, leaseId, sent: false };
    return { ok: true, leaseId, sent: true, ...(await send(session, leaseId, channel)) };
  } catch (error) {
    // The lease has started by the time sending can fail this way.
    if (error instanceof EsignError)
      return { ok: true, leaseId, sent: false, message: error.message };
    if (error instanceof LeaseServiceError)
      return refuse(error.message, error.field ? { [error.field]: error.message } : {});
    throw error;
  }
}

export type SendState = { ok?: boolean; message?: string; emailed?: EmailedSigner[] };

export async function prepareSigningAction(leaseId: string): Promise<SendState> {
  const session = await requireManagerRole();
  try {
    return { ok: true, ...(await send(session, leaseId, await sessionChannel(session))) };
  } catch (error) {
    if (error instanceof EsignError) return { message: error.message };
    throw error;
  }
}

/** Emails everyone who has not signed yet: their first email, or a reminder. */
export async function emailSignersAction(leaseId: string): Promise<SendState> {
  const session = await requireManagerRole();
  const channel = await sessionChannel(session);
  if (channel.mode === 'off') return { message: channel.reason };
  if (!(await sentCopyIsCurrent(session.organizationId, leaseId)))
    return { message: 'The lease changed after it was sent. Send it again.' };
  const emailed = await emailSigners(session, leaseId, channel);
  const message = emailed.length ? emailProblem(emailed) : 'Everyone has signed.';
  return message ? { message, emailed } : { ok: true, emailed };
}

export async function signingStatusAction(leaseId: string): Promise<string> {
  const session = await requireManagerRole();
  const envelope = await getLeaseSignStatus(session.organizationId, leaseId);
  return envelope.status;
}
