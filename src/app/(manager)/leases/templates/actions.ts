'use server';

import { revalidatePath } from 'next/cache';
import { requireManagerRole } from '@/lib/auth/access';
import {
  TemplateError,
  createTemplate,
  deleteUnusedTemplate,
  publishTemplate,
  saveTemplateDraft,
  setTemplateProperties,
  templateVersion,
  templateVersions,
  type DraftSaved,
  type PublishResult,
  type TemplateConflict,
  type TemplateSource,
  type VersionSummary,
} from '@/lib/lease-create/template-service';
import type { TemplateContent } from '@/lib/lease-create/templates';

type Failed = { error: string };

const LIBRARY = '/leases/templates';

function failed(error: unknown, fallback: string): Failed {
  if (error instanceof TemplateError) return { error: error.message };
  console.error(error);
  return { error: fallback };
}

/** Creates a template and, when properties are given, makes it their default. */
export async function createTemplateAction(
  source: TemplateSource,
  propertyIds: string[] = [],
): Promise<{ id: string } | Failed> {
  const session = await requireManagerRole();
  try {
    const { id } = await createTemplate(session.organizationId, source, session.name);
    if (propertyIds.length) await setTemplateProperties(session.organizationId, id, propertyIds);
    revalidatePath(LIBRARY);
    return { id };
  } catch (error) {
    return failed(error, 'The template could not be created.');
  }
}

/** Runs after every pause in typing, so it leaves the page cache alone. */
export async function saveTemplateDraftAction(
  id: string,
  content: TemplateContent,
  revision: number,
): Promise<DraftSaved | TemplateConflict | Failed> {
  const session = await requireManagerRole();
  try {
    return await saveTemplateDraft(session.organizationId, id, {
      content,
      revision: Number(revision),
      by: session.name,
    });
  } catch (error) {
    return failed(error, 'Your changes could not be saved.');
  }
}

export async function publishTemplateAction(
  id: string,
  revision: number,
): Promise<PublishResult | Failed> {
  const session = await requireManagerRole();
  try {
    const result = await publishTemplate(session.organizationId, id, {
      revision: Number(revision),
      by: session.name,
    });
    if ('template' in result) revalidatePath(LIBRARY);
    return result;
  } catch (error) {
    return failed(error, 'The template could not be published.');
  }
}

export async function templateVersionsAction(
  id: string,
): Promise<{ versions: VersionSummary[] } | Failed> {
  const session = await requireManagerRole();
  try {
    return { versions: await templateVersions(session.organizationId, id) };
  } catch (error) {
    return failed(error, 'The history could not be loaded.');
  }
}

export async function templateVersionAction(
  id: string,
  version: number,
): Promise<{ content: TemplateContent } | Failed> {
  const session = await requireManagerRole();
  try {
    return { content: await templateVersion(session.organizationId, id, Number(version)) };
  } catch (error) {
    return failed(error, 'That version could not be loaded.');
  }
}

export async function setTemplatePropertiesAction(
  id: string,
  propertyIds: string[],
): Promise<{ ok: true } | Failed> {
  const session = await requireManagerRole();
  try {
    await setTemplateProperties(session.organizationId, id, propertyIds);
    revalidatePath(LIBRARY);
    return { ok: true };
  } catch (error) {
    return failed(error, 'The properties could not be updated.');
  }
}

export async function deleteLeaseTemplateAction(id: string): Promise<{ ok: true } | Failed> {
  const session = await requireManagerRole();
  try {
    await deleteUnusedTemplate(session.organizationId, id);
    revalidatePath(LIBRARY);
    return { ok: true };
  } catch (error) {
    return failed(error, 'The template could not be deleted.');
  }
}
