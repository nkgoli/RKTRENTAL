import { AREAS, type Access } from '@/lib/auth/areas';
import { parseOwnerInput, type OwnerInput } from '@/lib/owners/validation';

export type MemberInput = OwnerInput & { access: Access };
export type MemberErrors = Partial<Record<keyof MemberInput, string>>;

type TeamForm = Pick<FormData, 'get' | 'getAll'>;

/** Somebody on the team needs an email, to sign in with, and something to do. */
export function parseMember(
  form: TeamForm,
): { ok: true; data: MemberInput } | { ok: false; errors: MemberErrors } {
  const person = parseOwnerInput(form);
  const errors: MemberErrors = person.ok ? {} : { ...person.errors };
  const all = form.get('access') === 'ALL';
  const chosen = form.getAll('area');
  const areas = AREAS.filter((area) => chosen.includes(area));
  if (!all && !areas.length) errors.access = 'Choose at least one.';
  if (!person.ok || Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, data: { ...person.data, access: all ? 'ALL' : areas } };
}
