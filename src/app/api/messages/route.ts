import { personOf, type Person } from '@/lib/auth/person';
import { getSession } from '@/lib/auth/server-session';
import type { AuthSession } from '@/lib/auth/session';
import { sessionChannel } from '@/lib/mail/channel';
import { filesProblem, inboxPath, membersFrom, MessageError, PLACE } from '@/lib/messages/core';
import { loadInbox, loadThread } from '@/lib/messages/load';
import { messageSent } from '@/lib/messages/news';
import { sendMessage } from '@/lib/messages/store';

export const runtime = 'nodejs';

const answer = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { 'cache-control': 'private, no-store' } });
const refuse = (error: string, status = 400) => answer({ error }, status);

/** Whoever writes to tenants, and tenants. */
async function reader(): Promise<{ session: AuthSession; person: Person } | Response> {
  const session = await getSession();
  const person = session && personOf(session, ['LEASING']);
  return person ? { session, person } : refuse('Sign in again.', session ? 403 : 401);
}

const number = (value: string | null) => {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 && parsed < 2 ** 31 ? parsed : undefined;
};

/**
 * GET /api/messages — somebody's conversations, with what is open beside them: `with` (its tenants),
 * `sent` (what went to a whole building) or `people` (whom they can write to), and as many `rows`. With
 * `before`, only the older messages of a conversation.
 */
export async function GET(request: Request) {
  const who = await reader();
  if (who instanceof Response) return who;
  const { session, person } = who;
  const asked = new URL(request.url).searchParams;
  const members = asked.get('with') ?? undefined;
  const before = number(asked.get('before'));
  if (members && before) {
    const thread = await loadThread(person, members, { before });
    return thread ? answer({ messages: thread.messages }) : refuse('This is gone.', 404);
  }
  return answer(
    await loadInbox(
      person,
      { members, sent: asked.get('sent') ?? undefined, people: asked.has('people') },
      {
        rows: Math.min(number(asked.get('rows')) ?? 0, 1000) || undefined,
        mails: async () => (await sessionChannel(session)).mode !== 'off',
      },
    ),
  );
}

/**
 * POST /api/messages — sends a message (multipart): to the tenants in `with` or to everybody in a
 * `building`, `text` and up to five times `file`, with a `key` made up for it. A browser that sends the
 * form by itself, before the page's script is there, is led back to the conversation.
 */
export async function POST(request: Request) {
  const who = await reader();
  if (who instanceof Response) return who;
  const { session, person } = who;
  const byForm = request.headers.get('accept')?.includes('text/html');
  const back = (path: string) => new Response(null, { status: 303, headers: { Location: path } });
  let members = '';
  try {
    const form = await request.formData();
    const field = (name: string) => {
      const value = form.get(name);
      return typeof value === 'string' ? value : '';
    };
    members = membersFrom(field('with'));
    const building = field('building');
    const chosen = form.getAll('file').filter((one) => one instanceof File && one.size > 0);
    const files = chosen as File[];
    // Before all of them are read into memory.
    const wrong = filesProblem(files);
    if (wrong) throw new MessageError(wrong);
    const sent = await sendMessage(person, {
      to: building ? { building } : { members },
      text: field('text'),
      key: field('key'),
      files: await Promise.all(
        files.map(async (file) => ({
          name: file.name,
          type: file.type,
          body: new Uint8Array(await file.arrayBuffer()),
        })),
      ),
    });
    messageSent(
      session,
      sent.places.map(({ conversationId }) => conversationId),
    );
    if (byForm)
      return back(
        building
          ? `${PLACE.LANDLORD}?sent=${sent.id}`
          : inboxPath(person.side, sent.places[0].members),
      );
    return answer({ id: sent.id }, 201);
  } catch (error) {
    const known = error instanceof MessageError;
    if (!known) console.error('A message could not be sent', error);
    if (byForm) {
      const known = members.length < 2000 && /^[\w,-]+$/.test(members);
      const place = known ? `${inboxPath(person.side, members)}&` : `${PLACE[person.side]}?`;
      return back(`${place}notice=not-sent`);
    }
    return known ? refuse(error.message, 409) : refuse('The message could not be sent.', 500);
  }
}
