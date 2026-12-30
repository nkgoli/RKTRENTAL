import { runsAll } from '@/lib/auth/areas';
import { getSession } from '@/lib/auth/server-session';
import { parseCompany, type CompanyProblems } from '@/lib/company/input';
import { readLogo } from '@/lib/company/logo';
import { saveCompany } from '@/lib/company/store';
import { MAX_FILE_BYTES } from '@/lib/storage/types';

export const runtime = 'nodejs';

const answer = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { 'cache-control': 'private, no-store' } });
const refuse = (problems: CompanyProblems, message = '', status = 400) =>
  answer({ problems, message }, status);

/**
 * POST /api/company: keeps the company's `name`, `address`, `phone` and `email` (multipart). `logo` is a
 * picture, and `remove` takes the one away that is there.
 */
export async function POST(request: Request) {
  const session = await getSession();
  if (!session) return refuse({}, 'Sign in again.', 401);
  if (!runsAll(session)) return refuse({}, 'You can’t change the company.', 403);
  try {
    const form = await request.formData();
    const parsed = parseCompany(form);
    const file = form.get('logo');
    const chosen = file instanceof File && file.size > 0 ? file : null;
    const logo = !chosen
      ? null
      : chosen.size > MAX_FILE_BYTES
        ? { problem: 'A logo can have up to 25 MB.' }
        : await readLogo(new Uint8Array(await chosen.arrayBuffer()));
    const problem = logo && 'problem' in logo ? logo.problem : undefined;
    if (!parsed.ok || (logo && 'problem' in logo))
      return refuse({ ...(!parsed.ok && parsed.problems), ...(problem && { logo: problem }) });
    const company = await saveCompany(
      session,
      parsed.data,
      logo ?? (form.get('remove') ? null : undefined),
    );
    return answer({ saved: true, company });
  } catch (error) {
    console.error('A company could not be saved', error);
    return refuse({}, 'The company could not be saved. Try again.', 500);
  }
}
