import { describe, expect, it } from 'vitest';
import { parseApplication } from '@/lib/applications/fields';

/** An application as somebody in the office copies it from paper. */
const now = new Date('2026-12-28T18:30:00.000Z');
const read = (given: Record<string, string>, at = now, zone?: string) => {
  const data = new FormData();
  for (const [name, value] of Object.entries({
    ...{ name: 'Rosa Lind', home: 'unit', appliedOn: '2026-12-20' },
    ...given,
  }))
    data.append(name, value);
  return parseApplication(data, at, zone);
};
const facts = (given: Record<string, string>) => {
  const read_ = read(given);
  if (!read_.ok) throw new Error(JSON.stringify(read_.problems));
  return read_.data;
};
const problems = (given: Record<string, string>) => {
  const read_ = read(given);
  return read_.ok ? {} : read_.problems;
};

describe('an application that is typed in', () => {
  it('can be no more than a name, a home and a day', () => {
    expect(facts({})).toEqual({
      ...{ name: 'Rosa Lind', email: null, phone: null, income: null, movesIn: null, note: null },
      ...{ home: 'unit', applied: { on: '2026-12-20', at: new Date('2026-12-20T12:00:00.000Z') } },
    });
  });

  it('is read as people write', () => {
    expect(
      facts({
        ...{ name: '  Rosa Lind ', email: ' rosa@example.test ', phone: '512 555 0177' },
        ...{ income: '$4,200.5', movesIn: '2027-01-15', note: ' Has a cat ' },
      }),
    ).toMatchObject({
      ...{ name: 'Rosa Lind', email: 'rosa@example.test', phone: '512 555 0177' },
      ...{ income: '4200.50', movesIn: new Date('2027-01-15T00:00:00.000Z'), note: 'Has a cat' },
    });
  });

  it('can have come today, which is tomorrow already further east', () => {
    expect(facts({ appliedOn: '2026-12-28' }).applied).toEqual({ on: '2026-12-28', at: now });
    expect(facts({ appliedOn: '2026-12-29' }).applied.at).toBe(now);
    // In the evening there it is the next day in UTC already.
    const evening = new Date('2026-12-30T02:00:00.000Z');
    expect(read({ appliedOn: '2026-12-29' }, evening, 'America/Chicago')).toMatchObject({
      ...{ ok: true, data: { applied: { on: '2026-12-29', at: evening } } },
    });
    expect(problems({ appliedOn: '2026-12-30' })).toEqual({
      appliedOn: 'This date is in the future.',
    });
    for (const appliedOn of ['', '2026-02-30', 'yesterday'])
      expect(problems({ appliedOn })).toEqual({ appliedOn: 'Enter the day they applied.' });
  });

  it.each([
    [{ name: ' ' }, { name: 'Enter the applicant’s full name.' }],
    [{ email: 'rosa' }, { email: 'Enter a valid email.' }],
    // The letter that tells them no could not go out to it.
    [{ email: 'rosa@example' }, { email: 'Enter a valid email.' }],
    [{ email: '.rosa@example.test' }, { email: 'Enter a valid email.' }],
    [{ income: 'a lot' }, { income: 'Enter an amount, for example 5200.' }],
    [{ movesIn: '2027-02-30' }, { movesIn: 'Enter a valid date.' }],
    [{ home: '' }, { home: 'Choose a home.' }],
    [{ note: 'x'.repeat(2001) }, { note: 'Notes can be up to 2000 characters.' }],
  ])('says what is wrong with %o', (given, expected) => {
    expect(problems(given as Record<string, string>)).toEqual(expected);
  });

  it('names everything at once, and a phone number nobody can call', () => {
    expect(Object.keys(problems({ name: '', phone: 'none', home: '', appliedOn: '' }))).toEqual([
      ...['name', 'phone', 'appliedOn', 'home'],
    ]);
    expect(facts({ note: 'x'.repeat(2000) }).note).toHaveLength(2000);
  });
});
