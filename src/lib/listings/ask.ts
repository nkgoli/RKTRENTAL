import { validateRecoveryEmail } from '@/lib/auth/recovery-fields';
import { validPhone, type FormLike } from '@/lib/tenants/validation';

/** What somebody who found a home fills in, checked the same way in their browser and here. */

export const NAME_LENGTH = 120;
export const QUESTION_LENGTH = 1000;

export type Asking = { name: string; email: string; phone: string; text: string };
export type AskingProblems = Partial<Record<keyof Asking, string>>;

/** Nobody sees this field, and no browser fills it in by itself. Whatever does is a machine. */
export const TRAP = 'subject';
export const isMachine = (form: FormLike): boolean => Boolean(form.get(TRAP));

const typed = (form: FormLike, name: keyof Asking) => {
  const value = form.get(name);
  return typeof value === 'string' ? value : '';
};

export const askingOf = (form: FormLike): Asking => ({
  name: typed(form, 'name').replace(/\s+/g, ' ').trim(),
  email: typed(form, 'email').trim().toLowerCase(),
  phone: typed(form, 'phone').trim(),
  text: typed(form, 'text').replace(/\r\n?/g, '\n').trim(),
});

/** What is wrong with it, by field. Null when nothing is. An application needs no question. */
export function askingProblems(
  { name, email, phone, text }: Asking,
  about: 'question' | 'application',
): AskingProblems | null {
  const problems: AskingProblems = {};
  if (name.length < 2) problems.name = 'Enter your name.';
  else if (name.length > NAME_LENGTH) problems.name = `Use ${NAME_LENGTH} characters or fewer.`;
  const wrong = validateRecoveryEmail(email);
  if (wrong) problems.email = wrong;
  if (about === 'question') {
    if (phone && !validPhone(phone)) problems.phone = 'Enter a valid phone number.';
    if (!text) problems.text = 'Write your question.';
    else if (text.length > QUESTION_LENGTH)
      problems.text = `Use ${QUESTION_LENGTH} characters or fewer.`;
  }
  return Object.keys(problems).length ? problems : null;
}
