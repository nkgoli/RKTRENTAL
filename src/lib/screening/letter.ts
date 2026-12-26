import { dateFormat } from '@/lib/date-format';
import { stateCode } from '@/lib/lease-create/us-states';
import type { Rules } from '@/lib/leasing/types';
import type { MailContent, MailPart } from '@/lib/mail/layout';
import { own } from '@/lib/own';
import { parseIsoDate, validPhone, type FormLike } from '@/lib/tenants/validation';

/** What somebody who doesn't get a home is told: why, and what the law wants said about a report. */

/** Why somebody doesn't get a home, in the words of the page. */
export const REASONS = {
  income: 'Income',
  credit: 'Credit',
  background: 'Background',
  evictions: 'Evictions',
  references: 'References',
  incomplete: 'Incomplete',
  date: 'Move-in date',
  rented: 'Already rented',
  other: 'Other',
} as const;
export type Reason = keyof typeof REASONS;
const ALL = Object.keys(REASONS) as Reason[];

/** Whoever made a report on somebody. */
export type Company = { name: string; address: string; phone: string };
/** What a score means. */
export type Scale = {
  /** The day it was worked out. */
  on: string;
  /** What it can be between. */
  low: number;
  high: number;
  /** What lowered it, the worst first. */
  factors: string[];
};
export type Score = Scale & { points: number };

/** All that a letter says. It is kept as it was, whatever becomes of names and rules later. */
export type Letter = {
  to: string;
  home: string;
  state: string;
  from: string;
  reasons: Reason[];
  /** The landlord's own words, for a reason that isn't on the list. */
  other: string;
  /** Only the rules they fall short of. */
  short: Rules;
  company: Company | null;
  score: Score | null;
};

/** Of a score that was held against somebody, the law wants to be told more than that. */
export const explainsScore = ({ company, score, reasons }: Letter) =>
  Boolean(company && score && reasons.includes('credit'));

const WORDS: Record<Reason, (letter: Letter) => string> = {
  income: ({ short: { incomeTimes: times } }) =>
    !times
      ? 'Insufficient income'
      : times === 1
        ? 'Income below the rent'
        : `Income below ${times} times the rent`,
  credit: ({ short: { credit } }) => (credit ? `Credit score below ${credit}` : 'Credit history'),
  background: () => 'Background check',
  evictions: () => 'Eviction records',
  references: () => 'References or rental history',
  incomplete: () => 'Incomplete application',
  date: () => 'Move-in date',
  rented: () => 'The home has already been rented',
  other: ({ other }) => other,
};

/** Washington has a form of its own for this, in these words (RCW 59.18.257). */
const WASHINGTON: Partial<Record<Reason, string>> = {
  background: 'Information received in a criminal record',
  evictions: 'Information received in a civil record',
  references: 'Information received from previous rental history or reference',
};
const FROM_REPORT: Reason[] = ['credit', 'background', 'evictions'];

function whyIn(letter: Letter): { text: string; why: MailPart } {
  const { state, home, reasons, company } = letter;
  if (stateCode(state) !== 'WA')
    return {
      text: `Thank you for applying for ${home}. We’ve decided not to rent it to you.`,
      why: { heading: 'Why', list: reasons.map((reason) => WORDS[reason](letter)) },
    };
  const reported = company && reasons.some((reason) => FROM_REPORT.includes(reason));
  return {
    text: `This notice is to inform you that your application for ${home} has been rejected.`,
    why: {
      heading: 'Adverse action on your application was based on the following',
      list: [
        ...(reported ? ['Information contained in a consumer report'] : []),
        ...reasons.map((reason) => WASHINGTON[reason] ?? WORDS[reason](letter)),
      ],
    },
  };
}

const longDay = dateFormat({ month: 'long', day: 'numeric', year: 'numeric' });

/** The letter as it is read before it is sent, and as it arrives. */
export function declineMail(letter: Letter): MailContent {
  const { to, home, from, state, company, score } = letter;
  const { text, why } = whyIn(letter);
  const parts = [why];
  if (company)
    parts.push({
      heading: 'The report',
      text: [
        'Our decision was based in whole or in part on a report from the company below. The company didn’t make the decision and can’t tell you why it was made.',
        'You can get a free copy of your report from the company if you ask within 60 days. You can also dispute with the company anything in the report that is wrong or incomplete.',
      ],
      facts: [
        { label: 'Company', value: company.name },
        { label: 'Address', value: company.address },
        { label: 'Phone', value: company.phone },
      ],
    });
  if (company && score && explainsScore(letter)) {
    const { points, on, low, high, factors } = score;
    const day = parseIsoDate(on);
    parts.push({
      heading: 'Your credit score',
      facts: [
        { label: 'Score', value: String(points) },
        { label: 'Lowest to highest', value: `${low} to ${high}` },
        { label: 'Date', value: day ? longDay(day) : '' },
        { label: 'From', value: company.name },
      ],
    });
    if (factors.length) parts.push({ heading: 'What lowered it most', list: factors });
  }
  return {
    subject: `Your application for ${home}`,
    heading: stateCode(state) === 'WA' ? 'Adverse action notice' : 'Your application',
    name: to,
    text: [text],
    parts,
    from,
  };
}

export type DeclineField =
  'reasons' | 'other' | 'name' | 'address' | 'phone' | 'on' | 'range' | 'factors';
export type DeclineProblems = Partial<Record<DeclineField, string>>;
export type DeclineData = FormLike & { getAll(name: string): FormDataEntryValue[] };

const text = (data: FormLike, name: string) => {
  const value = data.get(name);
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
};
/** One for each line. */
const lines = (data: FormLike, name: string) => {
  const value = data.get(name);
  return typeof value === 'string'
    ? value.split('\n').flatMap((line) => line.replace(/\s+/g, ' ').trim() || [])
    : [];
};

const DAY = 86_400_000;
export const MAX_OTHER = 200;
/** Four, and one more when somebody was asked about too often. */
export const MAX_FACTORS = 5;

/** The company as it was typed, or what is missing. */
function parseCompany(data: FormLike, problems: DeclineProblems): Company {
  const [name, address, phone] = ['name', 'address', 'phone'].map((field) => text(data, field));
  if (!name || name.length > 120) problems.name = 'Enter the company’s name.';
  if (!address || address.length > 200) problems.address = 'Enter its address.';
  if (!validPhone(phone)) problems.phone = 'Enter its phone number.';
  return { name, address, phone };
}

/** What has to be said about a score, or what is missing. */
function parseScore(data: FormLike, points: number, now: Date, problems: DeclineProblems): Score {
  const on = text(data, 'on');
  const day = parseIsoDate(on);
  const [low, high] = ['low', 'high'].map((field) => Number(text(data, field)));
  const factors = lines(data, 'factors');
  if (!day) problems.on = 'Enter the day of the score.';
  // Where they are, it can be tomorrow already.
  else if (day.getTime() > now.getTime() + DAY) problems.on = 'This date is in the future.';
  const fits = 0 < low && low <= points && points <= high && high <= 1000;
  if (!fits || ![low, high].every(Number.isInteger))
    problems.range = `Enter a range that ${points} fits in.`;
  if (!factors.length) problems.factors = 'Copy this from the report.';
  else if (factors.length > MAX_FACTORS) problems.factors = `Enter up to ${MAX_FACTORS} lines.`;
  else if (factors.some((factor) => factor.length > 160)) problems.factors = 'Make it shorter.';
  return { points, on, low, high, factors };
}

/** Puts what was filled in into a letter, or says what is missing. */
export function completed(
  letter: Letter,
  data: DeclineData,
  {
    asks,
    now,
  }: {
    /** Nobody but the landlord knows who made the report. */
    asks: boolean;
    now: Date;
  },
): { letter: Letter } | { problems: DeclineProblems } {
  const problems: DeclineProblems = {};
  const chosen = data.getAll('reason');
  const reasons = ALL.filter((reason) => chosen.includes(reason));
  if (!reasons.length) problems.reasons = 'Choose a reason.';
  const other = reasons.includes('other') ? text(data, 'other') : '';
  if (reasons.includes('other') && !other) problems.other = 'Say why.';
  if (other.length > MAX_OTHER) problems.other = `Use up to ${MAX_OTHER} characters.`;
  const company = !asks
    ? letter.company
    : data.get('company')
      ? parseCompany(data, problems)
      : null;
  const filled = { ...letter, reasons, other, company };
  const score =
    letter.score && explainsScore(filled)
      ? parseScore(data, letter.score.points, now, problems)
      : null;
  return Object.keys(problems).length ? { problems } : { letter: { ...filled, score } };
}

/** Reasons from before there were letters. */
const EARLIER: Record<string, Reason> = {
  'credit-below-criteria': 'credit',
  'background-review': 'background',
  'eviction-review': 'evictions',
  'application-incomplete': 'incomplete',
};

/** Why somebody was declined, for the landlord. */
export function reasonText(reason: string | null, letter: Letter | null): string {
  if (letter)
    return letter.reasons.map((one) => (one === 'other' ? letter.other : REASONS[one])).join(', ');
  const earlier = own(EARLIER, reason ?? undefined);
  return earlier ? REASONS[earlier] : (reason ?? '');
}
