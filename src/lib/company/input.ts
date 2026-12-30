import { COMPANY_LENGTH } from '@/lib/auth/sign-up-fields';
import { validEmail } from '@/lib/notifications/reminder-content';
import { validPhone, type FormLike } from '@/lib/tenants/validation';
import type { Company } from './core';

/** What is typed about a company. Its name is empty where they do business in their own. */
export type CompanyDetails = Omit<Company, 'logo'>;
export type CompanyProblems = Partial<Record<keyof Company, string>>;

export const ADDRESS_LINES = 4;
export const ADDRESS_LENGTH = 200;

export function parseCompany(
  form: FormLike,
): { ok: true; data: CompanyDetails } | { ok: false; problems: CompanyProblems } {
  const typed = (name: string) => String(form.get(name) ?? '');
  const line = (value: string) => value.replace(/\s+/g, ' ').trim();
  const problems: CompanyProblems = {};
  const name = line(typed('name'));
  if (name.length > COMPANY_LENGTH) problems.name = `Use up to ${COMPANY_LENGTH} characters.`;
  const lines = typed('address').split('\n').map(line).filter(Boolean);
  const address = lines.join('\n');
  if (lines.length > ADDRESS_LINES) problems.address = `Use up to ${ADDRESS_LINES} lines.`;
  else if (address.length > ADDRESS_LENGTH)
    problems.address = `Use up to ${ADDRESS_LENGTH} characters.`;
  const phone = line(typed('phone'));
  if (phone && (phone.length > 40 || !validPhone(phone)))
    problems.phone = 'Enter a valid phone number.';
  const email = line(typed('email')).toLowerCase();
  if (email && !validEmail(email)) problems.email = 'Enter a valid email.';
  if (Object.keys(problems).length) return { ok: false, problems };
  return {
    ok: true,
    data: { name, address: address || null, phone: phone || null, email: email || null },
  };
}
