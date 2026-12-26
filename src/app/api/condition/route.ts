import { personOf } from '@/lib/auth/person';
import { getSession } from '@/lib/auth/server-session';
import { ConditionError } from '@/lib/condition/core';
import { addPhoto } from '@/lib/condition/store';
import { MAX_FILE_BYTES } from '@/lib/storage/types';

export const runtime = 'nodejs';

const refuse = (error: string, status = 400) => Response.json({ error }, { status });

/** POST /api/condition — a photo of a room (multipart: room, file), from a landlord or a tenant. */
export async function POST(request: Request) {
  const session = await getSession();
  const person = session && personOf(session);
  if (!person) return refuse('Sign in again.', session ? 403 : 401);
  try {
    const form = await request.formData();
    const [room, file] = [form.get('room'), form.get('file')];
    if (typeof room !== 'string' || !(file instanceof File)) return refuse('Choose a photo.');
    if (file.size > MAX_FILE_BYTES) return refuse('A photo can have up to 25 MB.');
    const id = await addPhoto(person, room, new Uint8Array(await file.arrayBuffer()));
    return Response.json({ id }, { status: 201 });
  } catch (error) {
    if (error instanceof ConditionError) return refuse(error.message, 409);
    console.error('A photo of a room could not be kept', error);
    return refuse('The photo could not be saved.', 500);
  }
}
