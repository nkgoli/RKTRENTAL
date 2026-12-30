'use server';

import { requireArea, requireTeam } from '@/lib/auth/access';
import { aboutOf, parseNote, type About, type NoteProblems } from '@/lib/notes/core';
import { addNote, changeNote, deleteNote, NoteError } from '@/lib/notes/store';

type Saved = { saved: true } | { problems: NoteProblems; message?: string };

/** The whole team writes about the homes. Tenants and their leases are the work of some. */
const writer = (about: About) =>
  'unitId' in about || 'propertyId' in about ? requireTeam() : requireArea('LEASING');

/** Why it didn't work, where that is for them to read. */
async function refused(change: Promise<void>): Promise<string | null> {
  try {
    await change;
    return null;
  } catch (error) {
    if (!(error instanceof NoteError)) throw error;
    return error.message;
  }
}

export async function addNoteAction(about: About, data: FormData): Promise<Saved> {
  const its = aboutOf(about);
  const session = await writer(its);
  const written = parseNote(data);
  if ('problems' in written) return written;
  const message = await refused(addNote(session, its, written.text));
  return message ? { problems: {}, message } : { saved: true };
}

/** Puts a note right. */
export async function saveNoteAction(about: About, id: string, data: FormData): Promise<Saved> {
  const its = aboutOf(about);
  const { organizationId } = await writer(its);
  const written = parseNote(data);
  if ('problems' in written) return written;
  const which = { id: String(id), about: its };
  const message = await refused(changeNote(organizationId, which, written.text));
  return message ? { problems: {}, message } : { saved: true };
}

export async function deleteNoteAction(about: About, id: string): Promise<{ message?: string }> {
  const its = aboutOf(about);
  const { organizationId } = await writer(its);
  const message = await refused(deleteNote(organizationId, { id: String(id), about: its }));
  return { message: message ?? undefined };
}
