import type { FormLike } from '@/lib/tenants/validation';

/** What the team of a landlord writes down for itself. Tenants and owners never see it. */

/** What a note is about: a tenant, a lease, a home, or a building as a whole. */
export type About =
  { tenantId: string } | { leaseId: string } | { unitId: string } | { propertyId: string };

const KINDS = ['tenantId', 'leaseId', 'unitId', 'propertyId'] as const;

/** What a browser says a note is about: one thing, and nothing that would find others as well. */
export function aboutOf(sent: object): About {
  const kind = KINDS.find((one) => one in sent) ?? 'tenantId';
  return { [kind]: String((sent as Record<string, unknown>)[kind]) } as About;
}

export type Note = {
  id: string;
  text: string;
  /** Who wrote it, and the day that was for whoever reads it: "2026-12-30". */
  by: string;
  on: string;
  /** It says something else than at first. */
  edited: boolean;
};

/** The latest notes about a home or a building, and how many there are. */
export type Noted = { notes: Note[]; noteCount: number };

export const MAX_NOTE_LENGTH = 2000;

export type NoteProblems = { body?: string };

/** What somebody wrote down, or what is wrong with it. */
export function parseNote(form: FormLike): { text: string } | { problems: NoteProblems } {
  const value = form.get('body');
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) return { problems: { body: 'Write a note before saving.' } };
  if (text.length > MAX_NOTE_LENGTH)
    return { problems: { body: `Notes can be up to ${MAX_NOTE_LENGTH} characters.` } };
  return { text };
}
