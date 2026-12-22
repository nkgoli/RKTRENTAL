'use server';

import { requireManagerRole } from '@/lib/auth/access';
import { getLeaseSignStatus, sendLeaseForSignature, signingProblem } from '@/lib/esign/service';
import { EsignError } from '@/lib/esign/types';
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
import { STEP } from '@/lib/lease-create/types';
import { LeaseServiceError } from '@/lib/leases/service';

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
  | { ok: true; leaseId: string; sent: boolean; message?: string }
  | { ok: false; message: string; errors: Record<string, string> }
  | { conflict: DraftSnapshot };

const first = (errors: Record<string, string>) =>
  Object.values(errors)[0] ?? 'The lease could not be started.';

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
    if (input.send) {
      const problem = await signingProblem(organizationId, leaseId);
      if (problem) return refuse(problem.message, { signers: problem.message });
    }
    const started = await activateDraftLease(organizationId, leaseId, draft);
    if (!started.ok) return refuse(first(started.errors), started.errors);
    if (!input.send) return { ok: true, leaseId, sent: false };
    await sendLeaseForSignature(organizationId, leaseId);
    return { ok: true, leaseId, sent: true };
  } catch (error) {
    // The lease has started by the time sending can fail this way.
    if (error instanceof EsignError)
      return { ok: true, leaseId, sent: false, message: error.message };
    if (error instanceof LeaseServiceError)
      return refuse(error.message, error.field ? { [error.field]: error.message } : {});
    throw error;
  }
}

export type SendState = { ok?: boolean; message?: string };

export async function prepareSigningAction(leaseId: string): Promise<SendState> {
  const session = await requireManagerRole();
  try {
    await sendLeaseForSignature(session.organizationId, leaseId);
    return { ok: true };
  } catch (error) {
    if (error instanceof EsignError) return { message: error.message };
    throw error;
  }
}

export async function signingStatusAction(leaseId: string): Promise<string> {
  const session = await requireManagerRole();
  const envelope = await getLeaseSignStatus(session.organizationId, leaseId);
  return envelope.status;
}
