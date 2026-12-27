import type { FileField } from '@/lib/storage/types';
import type { publicDocument } from '@/lib/storage/http';

/** What the browser asks of the server about a file. */

/** A file as the server has it now. */
export type SavedFile = ReturnType<typeof publicDocument>;

export type FileProblems = Partial<Record<FileField, string>>;

const address = (id: string) => `/api/files/${encodeURIComponent(id)}`;

/** Why the server refused. Whatever else went wrong isn't for people to read. */
async function refusal(answer: Response): Promise<{ error: string; field?: FileField }> {
  const { code, error, field } = await answer.json().catch(() => ({}));
  if (!code || !error) throw new Error('The server did not say why.');
  return { error, field };
}

/** Deletes a file, or says why it stays. One that is gone already is as good as deleted. */
export async function deleteFile(id: string): Promise<{ message: string } | void> {
  const answer = await fetch(address(id), { method: 'DELETE' });
  if (!answer.ok && answer.status !== 404) return { message: (await refusal(answer)).error };
}

/** Changes what is given of a file, or says what is wrong with it. */
export async function changeFile(
  id: string,
  change: {
    name?: string;
    kind?: string;
    caption?: string;
    targetType?: string;
    targetId?: string;
    leftOut?: boolean;
  },
): Promise<{ saved: true; file: SavedFile } | { problems: FileProblems; message: string }> {
  const answer = await fetch(address(id), {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(change),
  });
  if (answer.ok) return { saved: true, file: (await answer.json()).file };
  const { error, field } = await refusal(answer);
  return { problems: field ? { [field]: error } : {}, message: error };
}
