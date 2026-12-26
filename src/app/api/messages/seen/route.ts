import { personOf } from '@/lib/auth/person';
import { getSession } from '@/lib/auth/server-session';
import { keepUnread, markSeen } from '@/lib/messages/store';

export const runtime = 'nodejs';

/**
 * POST /api/messages/seen — somebody has looked at a conversation: `with` its tenants, up to the message
 * with this `number`. With `unread`, somebody on the team wants to come back to it.
 */
export async function POST(request: Request) {
  const session = await getSession();
  const person = session && personOf(session, ['LEASING']);
  if (!person) return Response.json({ error: 'Sign in again.' }, { status: session ? 403 : 401 });
  const asked = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const members = asked?.with;
  if (typeof members !== 'string' || !members)
    return Response.json({ error: 'Say which conversation.' }, { status: 400 });
  if (asked?.unread === true) await keepUnread(person, members);
  else await markSeen(person, members, Number(asked?.number));
  return new Response(null, { status: 204 });
}
