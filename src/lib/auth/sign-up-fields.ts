import { validateRecoveryEmail } from './recovery-fields';

export type SignUpFields = { name: string; email: string; company: string };
export type SignUpErrors = Partial<Record<keyof SignUpFields, string>>;
export type SignUpState = SignUpFields & {
  attempt: number;
  errors?: SignUpErrors;
  error?: string;
  sent?: boolean;
  /** Where a sandbox shows the email it did not send. */
  mail?: string;
};

export const NAME_LENGTH = 100;
export const COMPANY_LENGTH = 120;

export const signUpFields = (form: FormData): SignUpFields => {
  const typed = (key: keyof SignUpFields) =>
    String(form.get(key) ?? '')
      .replace(/\s+/g, ' ')
      .trim();
  return { name: typed('name'), email: typed('email'), company: typed('company') };
};

/** What is wrong with them, by field. Null when nothing is. */
export function signUpErrors({ name, email, company }: SignUpFields): SignUpErrors | null {
  const errors: SignUpErrors = {};
  if (!name) errors.name = 'Enter your name.';
  else if (name.length > NAME_LENGTH) errors.name = `Use no more than ${NAME_LENGTH} characters.`;
  const wrong = validateRecoveryEmail(email);
  if (wrong) errors.email = wrong;
  if (company.length > COMPANY_LENGTH)
    errors.company = `Use no more than ${COMPANY_LENGTH} characters.`;
  return Object.keys(errors).length ? errors : null;
}
