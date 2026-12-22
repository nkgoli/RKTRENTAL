import { validEmail } from '@/lib/notifications/reminder-content';
import {
  parsePerson,
  type FieldErrors,
  type FormLike,
  type ParseResult,
} from '@/lib/tenants/validation';

export type OwnerInput = { name: string; email: string; phone: string | null };

/** An owner needs an email: it is what they sign in and sign leases with. */
export function parseOwnerInput(form: FormLike): ParseResult<OwnerInput> {
  const errors: FieldErrors = {};
  const { email, ...person } = parsePerson(form, errors, 'Enter a name.');
  if (!errors.email && !(email && validEmail(email))) errors.email = 'Enter a valid email.';
  if (!email || Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, data: { ...person, email } };
}
