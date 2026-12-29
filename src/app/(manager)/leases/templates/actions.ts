'use server';

import { requireArea } from '@/lib/auth/access';
import {
  TemplateError,
  archiveTemplate,
  chooseTemplates,
  createTemplate,
  deleteTemplate,
  listTemplates,
  publishTemplate,
  readyTemplate,
  saveTemplateDraft,
  templateVersion,
  templateVersions,
  type DraftSaved,
  type PublishResult,
  type ReadyMade,
  type TemplateConflict,
  type TemplateList,
  type TemplateSource,
  type VersionSummary,
} from '@/lib/lease-create/template-service';
import type { TemplateContent } from '@/lib/lease-create/templates';

type Failed = { error: string };

function failed(error: unknown, fallback: string): Failed {
  if (error instanceof TemplateError) return { error: error.message };
  console.error(error);
  return { error: fallback };
}

/** Everything the page shows, loaded again after a change. */
export async function loadTemplatesAction(): Promise<TemplateList> {
  const session = await requireArea('LEASING');
  return listTemplates(session.organizationId);
}

export async function createTemplateAction(
  source: TemplateSource,
): Promise<{ id: string } | Failed> {
  const session = await requireArea('LEASING');
  try {
    return await createTemplate(session.organizationId, source, session.name);
  } catch (error) {
    return failed(error, 'The template could not be created.');
  }
}

/** The template a lease is started from when a ready-made one is used as it is. */
export async function readyTemplateAction(source: ReadyMade): Promise<{ id: string } | Failed> {
  const session = await requireArea('LEASING');
  try {
    return await readyTemplate(session.organizationId, source, session.name);
  } catch (error) {
    return failed(error, 'The template could not be added.');
  }
}

/** Runs after every pause in typing, so it leaves the page cache alone. */
export async function saveTemplateDraftAction(
  id: string,
  content: TemplateContent,
  revision: number,
): Promise<DraftSaved | TemplateConflict | Failed> {
  const session = await requireArea('LEASING');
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
  const session = await requireArea('LEASING');
  try {
    return await publishTemplate(session.organizationId, id, {
      revision: Number(revision),
      by: session.name,
    });
  } catch (error) {
    return failed(error, 'The template could not be published.');
  }
}

export async function templateVersionsAction(
  id: string,
): Promise<{ versions: VersionSummary[] } | Failed> {
  const session = await requireArea('LEASING');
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
  const session = await requireArea('LEASING');
  try {
    return { content: await templateVersion(session.organizationId, id, Number(version)) };
  } catch (error) {
    return failed(error, 'That version could not be loaded.');
  }
}

/** Which template each of these properties uses; null leaves it to the property's state. */
export async function chooseTemplatesAction(
  choices: Record<string, string | null>,
): Promise<{ ok: true } | Failed> {
  const session = await requireArea('LEASING');
  try {
    await chooseTemplates(session.organizationId, choices);
    return { ok: true };
  } catch (error) {
    return failed(error, 'The properties could not be updated.');
  }
}

/** Puts a template away, or brings it back. */
export async function archiveTemplateAction(
  id: string,
  archived: boolean,
): Promise<{ ok: true } | Failed> {
  const session = await requireArea('LEASING');
  try {
    await archiveTemplate(session.organizationId, String(id), archived === true);
    return { ok: true };
  } catch (error) {
    return failed(
      error,
      `The template could not be ${archived === true ? 'archived' : 'restored'}.`,
    );
  }
}

export async function deleteLeaseTemplateAction(id: string): Promise<{ ok: true } | Failed> {
  const session = await requireArea('LEASING');
  try {
    await deleteTemplate(session.organizationId, id);
    return { ok: true };
  } catch (error) {
    return failed(error, 'The template could not be deleted.');
  }
}
