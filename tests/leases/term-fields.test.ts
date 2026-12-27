import { describe, expect, it } from 'vitest';
import {
  changedTerms,
  graceChoices,
  graceText,
  parseTermsChange,
  termValues,
  type TermValues,
} from '@/lib/leases/term-fields';

const d = (day: string) => new Date(`${day}T00:00:00.000Z`);
const now = new Date('2027-03-10T15:00:00.000Z');

const stored = {
  startDate: d('2026-12-01'),
  endDate: d('2027-11-30'),
  term: 'FIXED' as const,
  monthlyRent: '1500.00',
  rentDueDay: 1,
  lateFee: '75.5',
  graceDays: 5,
  deposit: '1500',
  petDeposit: '0',
  moveInFee: '0.00',
  prorateFirstMonth: true,
  prorateLastMonth: false,
  occupants: null,
};
const values: TermValues = {
  startDate: '2026-12-01',
  endDate: '2027-11-30',
  term: 'FIXED',
  monthlyRent: '1500',
  rentDueDay: '1',
  lateFee: '75.50',
  graceDays: '5',
  deposit: '1500',
  petDeposit: '',
  moveInFee: '',
  prorateFirstMonth: 'yes',
  prorateLastMonth: 'no',
  occupants: '',
};

describe('the terms of a lease in a form', () => {
  it('say what is stored, and nothing where there is none', () => {
    expect(termValues(stored)).toEqual(values);
    expect(termValues({ ...stored, occupants: 'Casey Rivera' }).occupants).toBe('Casey Rivera');
  });

  it('have no last day from month to month', () => {
    const monthly = { ...stored, term: 'MONTHLY' as const, endDate: d('2026-12-31') };
    expect(termValues(monthly)).toEqual({ ...values, term: 'MONTHLY', endDate: '' });
  });

  it('are the same however an amount is written', () => {
    const same = { monthlyRent: ' $1,500.00 ', lateFee: '75.5', petDeposit: '0', occupants: ' ' };
    expect(changedTerms(values, { ...values, ...same })).toEqual([]);
    expect(changedTerms(values, { ...values, monthlyRent: '1,500.01' })).toEqual(['monthlyRent']);
    // What can't be read is sent on, so that somebody hears of it.
    expect(changedTerms(values, { ...values, deposit: 'a lot' })).toEqual(['deposit']);
    expect(changedTerms(values, { ...values, deposit: '' })).toEqual(['deposit']);
  });

  it('leave out a last day that nobody sees', () => {
    expect(changedTerms(values, { ...values, term: 'MONTHLY', endDate: '2027-10-31' })).toEqual([
      'term',
    ]);
    const change = { startDate: '2026-12-15', endDate: '2027-12-14', term: 'FIXED_THEN_MONTHLY' };
    expect(changedTerms(values, { ...values, ...change })).toEqual(Object.keys(change));
  });
});

describe('a change of terms', () => {
  const read = (fields: Record<string, string>) => {
    const form = new FormData();
    for (const [name, value] of Object.entries(fields)) form.set(name, value);
    return parseTermsChange(form, now);
  };
  const problemsOf = (fields: Record<string, string>) => {
    const result = read(fields);
    return result.ok ? {} : result.problems;
  };

  it('is only what is named', () => {
    const options = { from: null, signatures: 'ask', confirmed: false };
    expect(read({})).toEqual({ ok: true, data: { terms: {}, ...options } });
    expect(read({ lateFee: '', graceDays: '0', occupants: ' ' })).toEqual({
      ok: true,
      data: { terms: { lateFee: '0.00', graceDays: 0, occupants: null }, ...options },
    });
    expect(
      read({
        ...values,
        ...{ term: 'FIXED_THEN_MONTHLY', monthlyRent: '$1,600', rentDueDay: '15' },
        ...{ petDeposit: '250', occupants: ' Casey Rivera ', from: '2027-05-01' },
        ...{ signatures: 'keep', confirmed: 'yes' },
      }),
    ).toEqual({
      ok: true,
      data: {
        terms: {
          ...{ startDate: d('2026-12-01'), endDate: d('2027-11-30'), term: 'FIXED_THEN_MONTHLY' },
          ...{ monthlyRent: '1600.00', rentDueDay: 15, lateFee: '75.50', graceDays: 5 },
          ...{ deposit: '1500.00', petDeposit: '250.00', moveInFee: '0.00' },
          ...{ prorateFirstMonth: true, prorateLastMonth: false, occupants: 'Casey Rivera' },
        },
        ...{ from: d('2027-05-01'), signatures: 'keep', confirmed: true },
      },
    });
  });

  it('says since when, where it is about rent', () => {
    for (const [name, value] of [
      ['monthlyRent', '1600'],
      ['rentDueDay', '5'],
    ]) {
      const about = { [name]: value };
      expect(problemsOf(about)).toEqual({ from: 'Choose a day.' });
      expect(problemsOf({ ...about, from: 'someday' })).toEqual({ from: 'Choose a day.' });
      expect(read({ ...about, from: 'start' })).toMatchObject({ ok: true, data: { from: null } });
    }
    expect(read({ lateFee: '50' })).toMatchObject({ ok: true });
  });

  it('says what is wrong with each field', () => {
    expect(
      problemsOf({
        ...{ startDate: '', endDate: '2027-02-30', monthlyRent: '0', rentDueDay: '29' },
        ...{ lateFee: 'some', graceDays: '45', deposit: '-1', petDeposit: '1.234' },
        ...{ moveInFee: '1e3', occupants: 'x'.repeat(201), from: 'start' },
      }),
    ).toEqual({
      startDate: 'Enter the first day.',
      endDate: 'Enter the last day.',
      monthlyRent: 'Enter the rent.',
      rentDueDay: 'Choose a day.',
      lateFee: 'Enter an amount.',
      graceDays: 'Enter 0 to 31 days.',
      deposit: 'Enter an amount.',
      petDeposit: 'Enter an amount.',
      moveInFee: 'Enter an amount.',
      occupants: 'Keep this to 200 characters.',
    });
    // Nobody rents from a year that was mistyped.
    for (const startDate of ['0227-01-01', '2207-01-01'])
      expect(problemsOf({ startDate })).toEqual({ startDate: 'Enter the first day.' });
  });

  it('knows no other term, and no other answer about the signatures', () => {
    expect(read({ term: 'FOREVER', signatures: 'maybe', confirmed: 'on' })).toEqual({
      ok: true,
      data: { terms: { term: undefined }, from: null, signatures: 'ask', confirmed: false },
    });
  });
});

it('offers the days that rent can be late, and the ones a lease has already', () => {
  expect(graceChoices(5)).toEqual([...Array(16).keys(), 20, 30]);
  expect(graceChoices(25).slice(-3)).toEqual([20, 25, 30]);
  expect([0, 1, 5].map(graceText)).toEqual(['The due day', '1 day', '5 days']);
});
