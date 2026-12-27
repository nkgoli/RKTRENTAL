import { personOf } from '@/lib/auth/person';
import { getSession } from '@/lib/auth/server-session';
import { sessionChannel } from '@/lib/mail/channel';
import { filesProblem, type RuleProblems } from '@/lib/rules/core';
import { parseRule } from '@/lib/rules/input';
import { ruleSaved } from '@/lib/rules/news';
import { RuleError, saveRule } from '@/lib/rules/store';
import { readFiles } from '@/lib/storage/attached';

export const runtime = 'nodejs';

const answer = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { 'cache-control': 'private, no-store' } });
const refuse = (problems: RuleProblems, message = '', status = 400) =>
  answer({ problems, message }, status);

/**
 * POST /api/house-rules: adds a house rule, or changes the one with this `id` (multipart). `title`,
 * `text` and up to five times `file`; `keep` names the files that stay, `place` where it counts,
 * `startsOn` since when, and with `tell` its tenants get an email. A new one has a `key` made up for it.
 */
export async function POST(request: Request) {
  const session = await getSession();
  if (!session) return refuse({}, 'Sign in again.', 401);
  const person = personOf(session, ['LEASING']);
  if (person?.side !== 'LANDLORD') return refuse({}, 'You can’t change house rules.', 403);
  try {
    const form = await request.formData();
    const field = (name: string) => {
      const value = form.get(name);
      return typeof value === 'string' ? value : '';
    };
    const chosen = form.getAll('file').filter((one) => one instanceof File && one.size > 0);
    const files = chosen as File[];
    const parsed = parseRule(form, files.length);
    // Before all of them are read into memory.
    const wrong = filesProblem(files);
    if (!parsed.ok || wrong)
      return refuse({ ...(!parsed.ok && parsed.problems), ...(wrong && { files: wrong }) });
    const { mode } = await sessionChannel(session);
    const saved = await saveRule(
      person,
      field('id') || null,
      { ...parsed.data, tell: parsed.data.tell && mode !== 'off' },
      { files: await readFiles(files), key: field('key') },
    );
    if (saved.told) ruleSaved(session, saved.id);
    return answer({ saved: true, ...saved });
  } catch (error) {
    if (error instanceof RuleError)
      return refuse(error.problems, Object.keys(error.problems).length ? '' : error.message, 409);
    console.error('A house rule could not be saved', error);
    return refuse({}, 'The rule could not be saved. Try again.', 500);
  }
}
