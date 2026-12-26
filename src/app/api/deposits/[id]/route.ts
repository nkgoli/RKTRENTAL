import { getSession } from '@/lib/auth/server-session';
import { personOf } from '@/lib/condition/store';
import { previewLetter } from '@/lib/deposits/send';
import { fileResponse } from '@/lib/storage/http';

export const runtime = 'nodejs';

const refuse = (error: string, status: number) => Response.json({ error }, { status });

/** GET /api/deposits/:lease — a deposit statement as the letter it is going to be, for the landlord. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  const person = session && personOf(session, ['MONEY']);
  if (!person || person.side !== 'LANDLORD') return refuse('Sign in again.', session ? 403 : 401);
  const file = await previewLetter(person, (await params).id);
  if (!file) return refuse('This statement could not be found.', 404);
  return fileResponse(file.body, { name: file.name, mimeType: 'application/pdf' }, 'inline');
}
