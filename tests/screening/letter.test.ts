import { describe, expect, it } from 'vitest';
import { mailText } from '@/lib/mail/layout';
import {
  completed,
  declineMail,
  explainsScore,
  reasonText,
  type Letter,
  type Reason,
} from '@/lib/screening/letter';

const now = new Date('2026-12-26T15:00:00.000Z');
const company = {
  name: 'Clearview Screening',
  address: '100 Example St, Austin, TX 78701',
  phone: '512-555-0100',
};
const score = {
  ...{ points: 612, on: '2026-12-20', low: 350, high: 850 },
  factors: ['Too many late payments', 'Balances are high'],
};
const letter = (over: Partial<Letter> = {}): Letter => ({
  to: 'Priya Nguyen',
  home: 'Maple Court · Unit 3B',
  state: 'TX',
  from: 'Harbor Homes',
  reasons: ['credit'],
  other: '',
  short: { incomeTimes: null, credit: 650 },
  company,
  score,
  ...over,
});
/** Heading by heading. */
const partsOf = (given: Letter) =>
  Object.fromEntries(
    (declineMail(given).parts ?? []).map(({ heading, ...rest }) => [heading, rest]),
  );
const why = (reasons: Reason[], over: Partial<Letter> = {}) =>
  partsOf(letter({ company: null, score: null, reasons, ...over })).Why.list;

describe('the letter to an applicant who is declined', () => {
  it('says no, why, and everything the law wants said about a report and its score', () => {
    expect(mailText(declineMail(letter()))).toBe(
      `Hello Priya Nguyen,

Thank you for applying for Maple Court · Unit 3B. We’ve decided not to rent it to you.

Why
- Credit score below 650

The report
Our decision was based in whole or in part on a report from the company below. The company didn’t make the decision and can’t tell you why it was made.
You can get a free copy of your report from the company if you ask within 60 days. You can also dispute with the company anything in the report that is wrong or incomplete.
Company: Clearview Screening
Address: 100 Example St, Austin, TX 78701
Phone: 512-555-0100

Your credit score
Score: 612
Lowest to highest: 350 to 850
Date: December 20, 2026
From: Clearview Screening

What lowered it most
- Too many late payments
- Balances are high

Harbor Homes`,
    );
    // Whoever sees the phone of somebody else learns nothing from it.
    expect(declineMail(letter())).toMatchObject({
      subject: 'Your application for Maple Court · Unit 3B',
      heading: 'Your application',
    });
  });

  it('names the rule somebody falls short of, and only that', () => {
    const rules = { incomeTimes: 3, credit: 650 };
    expect(why(['income', 'credit'], { short: rules })).toEqual([
      'Income below 3 times the rent',
      'Credit score below 650',
    ]);
    expect(why(['income'], { short: { ...rules, incomeTimes: 2.5 } })).toEqual([
      'Income below 2.5 times the rent',
    ]);
    expect(why(['income'], { short: { ...rules, incomeTimes: 1 } })).toEqual([
      'Income below the rent',
    ]);
    expect(why(['income', 'credit'], { short: { incomeTimes: null, credit: null } })).toEqual([
      'Insufficient income',
      'Credit history',
    ]);
  });

  it('has words for every reason', () => {
    expect(
      why(['background', 'evictions', 'references', 'incomplete', 'date', 'rented', 'other'], {
        other: 'You asked for a shorter lease',
      }),
    ).toEqual([
      'Background check',
      'Eviction records',
      'References or rental history',
      'Incomplete application',
      'Move-in date',
      'The home has already been rented',
      'You asked for a shorter lease',
    ]);
  });

  it('explains a score only where it was held against somebody', () => {
    expect(explainsScore(letter())).toBe(true);
    for (const over of [
      { reasons: ['rented'] },
      { company: null },
      { score: null },
    ] satisfies Partial<Letter>[]) {
      expect(explainsScore(letter(over))).toBe(false);
      expect(partsOf(letter(over))).not.toHaveProperty('Your credit score');
      expect(partsOf(letter(over))).not.toHaveProperty('What lowered it most');
    }
    // The report itself is named whatever the reason, with a score or without: it was in part why.
    for (const over of [{ reasons: ['rented'] }, { score: null }] satisfies Partial<Letter>[])
      expect(partsOf(letter(over))).toHaveProperty('The report');
    expect(partsOf(letter({ company: null }))).not.toHaveProperty('The report');
  });

  it('shows what is still missing while it is written', () => {
    const empty = letter({
      company: { name: '', address: '', phone: '' },
      score: { ...score, on: '', factors: [] },
    });
    expect(partsOf(empty)['Your credit score'].facts).toContainEqual({ label: 'Date', value: '' });
    expect(partsOf(empty)).not.toHaveProperty('What lowered it most');
  });

  it('keeps to the form that Washington has for it', () => {
    const notice = (reasons: Reason[], over: Partial<Letter> = {}) =>
      declineMail(letter({ state: 'WA', reasons, ...over }));
    const { heading, text, parts } = notice(['credit', 'background', 'evictions', 'references']);
    expect(heading).toBe('Adverse action notice');
    expect(text).toEqual([
      'This notice is to inform you that your application for Maple Court · Unit 3B has been rejected.',
    ]);
    expect(parts![0]).toEqual({
      heading: 'Adverse action on your application was based on the following',
      list: [
        'Information contained in a consumer report',
        'Credit score below 650',
        'Information received in a criminal record',
        'Information received in a civil record',
        'Information received from previous rental history or reference',
      ],
    });
    expect(parts!.map((part) => part.heading)).toContain('The report');
    // No report had a part in it.
    expect(notice(['rented']).parts![0].list).toEqual(['The home has already been rented']);
    expect(notice(['credit'], { company: null }).parts![0].list).toEqual([
      'Credit score below 650',
    ]);
    expect(notice(['rented'], { state: 'Washington' }).heading).toBe('Adverse action notice');
  });
});

describe('what is filled in', () => {
  const form = (given: Record<string, string | string[]>) => {
    const data = new FormData();
    for (const [name, value] of Object.entries(given))
      for (const one of [value].flat()) data.append(name, one);
    return data;
  };
  const named = { company: 'on', ...company };
  const scored = { on: score.on, low: '350', high: '850', factors: score.factors.join('\n') };
  const all = { reason: 'credit', ...named, ...scored };
  /** Nobody has said who made the report yet. */
  const asked = letter({ company: null, reasons: [], score: { ...score, factors: [] } });
  const fill = (given: Record<string, string | string[]>, draft = asked, asks = true) =>
    completed(draft, form(given), { asks, now });
  const problems = (given: Record<string, string | string[]>, draft?: Letter) => {
    const answer = fill(given, draft);
    return 'problems' in answer ? answer.problems : null;
  };

  it('makes a letter of it', () => {
    expect(fill(all)).toEqual({ letter: letter() });
    expect(
      fill({ ...all, name: '  Clearview \n Screening ', factors: '\n\n One \n  Two  \n' }),
    ).toEqual({ letter: letter({ score: { ...score, factors: ['One', 'Two'] } }) });
  });

  it('takes the reasons that exist, each once and in their order', () => {
    const { letter: made } = fill({
      reason: ['rented', 'credit-below-criteria', 'income', 'income', 'toString'],
      other: 'Nobody asked for this',
    }) as { letter: Letter };
    expect(made).toMatchObject({ reasons: ['income', 'rented'], other: '' });
    expect(problems({ ...named, reason: 'nothing' })).toEqual({ reasons: 'Choose a reason.' });
    expect(problems(named)).toEqual({ reasons: 'Choose a reason.' });
  });

  it('wants own words for another reason', () => {
    expect(problems({ ...named, reason: 'other', other: '  ' })).toEqual({ other: 'Say why.' });
    expect(problems({ ...named, reason: 'other', other: 'x'.repeat(201) })).toEqual({
      other: 'Use up to 200 characters.',
    });
    expect(fill({ ...named, reason: 'other', other: 'Too many cars' })).toMatchObject({
      letter: { reasons: ['other'], other: 'Too many cars' },
    });
  });

  it('wants the whole company, unless no company made the report', () => {
    expect(problems({ reason: 'rented', company: 'on' })).toEqual({
      name: 'Enter the company’s name.',
      address: 'Enter its address.',
      phone: 'Enter its phone number.',
    });
    expect(problems({ ...named, reason: 'rented', phone: 'call us' })).toEqual({
      phone: 'Enter its phone number.',
    });
    expect(problems({ ...named, reason: 'rented', name: 'x'.repeat(121) })).toHaveProperty('name');
    expect(problems({ ...named, reason: 'rented', address: 'x'.repeat(201) })).toHaveProperty(
      'address',
    );
    // Then there is nobody to name, and no score of theirs to explain.
    expect(fill({ reason: 'credit' })).toEqual({
      letter: letter({ company: null, score: null }),
    });
  });

  it('keeps to the company that a provider names', () => {
    const known = letter({ reasons: [] });
    expect(fill({ reason: 'rented', ...named, name: 'Somebody else' }, known, false)).toEqual({
      letter: letter({ reasons: ['rented'], score: null }),
    });
    // Nobody was screened at all.
    const none = letter({ company: null, score: null });
    expect(fill({ reason: 'rented', ...named }, none, false)).toEqual({
      letter: { ...none, reasons: ['rented'] },
    });
  });

  it('wants all about a score that was held against somebody', () => {
    expect(problems({ ...named, reason: 'credit' })).toEqual({
      on: 'Enter the day of the score.',
      range: 'Enter a range that 612 fits in.',
      factors: 'Copy this from the report.',
    });
    const wrong = (over: Record<string, string>) => problems({ ...all, ...over });
    for (const [low, high] of [
      ['613', '850'],
      ['300', '611'],
      ['300', '8500'],
      ['300.5', '850'],
      ['0', '850'],
      ['', '850'],
      ['low', 'high'],
    ])
      expect(wrong({ low, high }), `${low} to ${high}`).toEqual({
        range: 'Enter a range that 612 fits in.',
      });
    expect(wrong({ low: '612', high: '612' })).toBeNull();
    expect(wrong({ on: '2026-13-01' })).toHaveProperty('on', 'Enter the day of the score.');
    // Where they are, it can be tomorrow already.
    expect(wrong({ on: '2026-12-27' })).toBeNull();
    expect(wrong({ on: '2026-12-28' })).toEqual({ on: 'This date is in the future.' });
    expect(wrong({ factors: 'a\nb\nc\nd\ne' })).toBeNull();
    expect(wrong({ factors: 'a\nb\nc\nd\ne\nf' })).toEqual({ factors: 'Enter up to 5 lines.' });
    expect(wrong({ factors: 'x'.repeat(161) })).toEqual({ factors: 'Make it shorter.' });
  });
});

describe('the reasons on the page', () => {
  it('names them shortly, those from before there were letters too', () => {
    expect(
      reasonText('credit, other', letter({ reasons: ['credit', 'other'], other: 'A dog' })),
    ).toBe('Credit, A dog');
    expect(reasonText('credit-below-criteria', null)).toBe('Credit');
    expect(reasonText('application-incomplete', null)).toBe('Incomplete');
    expect(reasonText('Demo household not selected', null)).toBe('Demo household not selected');
    expect(reasonText('toString', null)).toBe('toString');
    expect(reasonText(null, null)).toBe('');
  });
});
