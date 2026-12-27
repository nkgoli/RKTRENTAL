import { parseLeaseDate } from '@/lib/leases/core';
import { RULE_LENGTH, TITLE_LENGTH, whereOf, type RuleProblems, type Where } from './core';

/** A rule as somebody has written it down. */
export type RuleInput = {
  title: string;
  text: string;
  where: Where;
  startsOn: Date;
  /** Of the files it has, those that stay. */
  keep: string[];
  /** Tenants get an email about it. */
  tell: boolean;
};

const [EARLIEST, LATEST] = [new Date(Date.UTC(1950, 0, 1)), new Date(Date.UTC(2100, 0, 1))];

/** `added`: how many files come with it. */
export function parseRule(
  form: FormData,
  added: number,
): { ok: true; data: RuleInput } | { ok: false; problems: RuleProblems } {
  const field = (name: string) => {
    const value = form.get(name);
    return typeof value === 'string' ? value.replace(/\r\n?/g, '\n').trim() : '';
  };
  const problems: RuleProblems = {};
  const title = field('title').replace(/\s+/g, ' ');
  if (!title) problems.title = 'Enter a title.';
  else if (title.length > TITLE_LENGTH) problems.title = `Use ${TITLE_LENGTH} characters or fewer.`;
  const text = field('text');
  const keep = form.getAll('keep').filter((id) => typeof id === 'string');
  if (text.length > RULE_LENGTH)
    problems.text = `Use ${RULE_LENGTH.toLocaleString('en-US')} characters or fewer.`;
  else if (!text && !keep.length && !added) problems.text = 'Write the rule or add a file.';
  const where = whereOf(field('place'));
  if (!where) problems.place = 'Choose where it applies.';
  const startsOn = parseLeaseDate(field('startsOn'));
  if (!startsOn || startsOn < EARLIEST || startsOn > LATEST) problems.startsOn = 'Enter a day.';
  if (Object.keys(problems).length || !where || !startsOn) return { ok: false, problems };
  return {
    ok: true,
    data: { title, text, where, startsOn, keep, tell: form.get('tell') === 'on' },
  };
}
