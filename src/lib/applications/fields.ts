import { parseLeaseDate, parseMoney } from '@/lib/leases/core';
import { momentOn } from '@/lib/maintenance/reported';
import { MAX_NOTE_LENGTH } from '@/lib/notes/core';
import { validEmail } from '@/lib/notifications/reminder-content';
import { parsePerson, type FieldErrors } from '@/lib/tenants/validation';

/** An application as it is typed in the office. */

export type ApplicationField =
  'name' | 'email' | 'phone' | 'income' | 'movesIn' | 'appliedOn' | 'home' | 'note';
export type ApplicationProblems = Partial<Record<ApplicationField, string>>;

/** One as the form shows it. */
export type ApplicationEntry = {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  incomeCents: number | null;
  /** Days, as "2026-12-24". */
  movesIn: string | null;
  appliedOn: string;
  home: { id: string; name: string };
  note: string | null;
};

export type ApplicationFacts = {
  name: string;
  email: string | null;
  phone: string | null;
  /** A month, as "5200.00". */
  income: string | null;
  movesIn: Date | null;
  /** The day they applied, and the moment that is kept for it. */
  applied: { on: string; at: Date };
  /** The id of its unit. */
  home: string;
  note: string | null;
};

/** On paper little of it has to be there: a name, the home and the day. */
export function parseApplication(
  form: Pick<FormData, 'get'>,
  now: Date,
  /** Where it is typed. */
  zone?: string,
): { ok: true; data: ApplicationFacts } | { ok: false; problems: ApplicationProblems } {
  const text = (name: ApplicationField) => {
    const value = form.get(name);
    return typeof value === 'string' ? value.trim() : '';
  };
  const wrong: FieldErrors = {};
  const { name, email, phone } = parsePerson(form, wrong, 'Enter the applicant’s full name.');
  const problems: ApplicationProblems = {
    ...(wrong.name && { name: wrong.name }),
    // Whoever is declined is emailed there, and later they sign in with it.
    ...((wrong.email || (email && !validEmail(email))) && { email: 'Enter a valid email.' }),
    ...(wrong.phone && { phone: wrong.phone }),
  };
  const income = parseMoney(text('income'));
  if (text('income') && !income) problems.income = 'Enter an amount, for example 5200.';
  const movesIn = parseLeaseDate(text('movesIn'));
  if (text('movesIn') && !movesIn) problems.movesIn = 'Enter a valid date.';
  const on = text('appliedOn');
  const at = momentOn(on, now, zone);
  if (at === 'ahead') problems.appliedOn = 'This date is in the future.';
  else if (!at) problems.appliedOn = 'Enter the day they applied.';
  const home = text('home');
  if (!home) problems.home = 'Choose a home.';
  const note = text('note');
  if (note.length > MAX_NOTE_LENGTH)
    problems.note = `Notes can be up to ${MAX_NOTE_LENGTH} characters.`;

  if (Object.keys(problems).length || !at || at === 'ahead') return { ok: false, problems };
  return {
    ok: true,
    data: { name, email, phone, income, movesIn, applied: { on, at }, home, note: note || null },
  };
}
