import { getSession } from '@/lib/auth/server-session';
import { conditionFile } from '@/lib/condition/pdf';
import { personOf } from '@/lib/condition/store';
import { fileResponse } from '@/lib/storage/http';

export const runtime = 'nodejs';

const refuse = (error: string, status: number) => Response.json({ error }, { status });

/** GET /api/condition/:id — a condition report as a PDF, for the landlord and those who lived there. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  const person = session && personOf(session);
  if (!person) return refuse('Sign in again.', session ? 403 : 401);
  const file = await conditionFile(person, (await params).id);
  if (!file) return refuse('This report could not be found.', 404);
  return fileResponse(file.body, { name: file.name, mimeType: 'application/pdf' }, 'inline');
}
