import { describe, expect, it } from 'vitest';
import { parseRepairInput, stageOfRepair } from '@/lib/maintenance/stages';

const now = new Date('2026-12-24T15:00:00.000Z');
const parse = (over: Record<string, string> = {}) =>
  parseRepairInput(
    new Map(
      Object.entries({ title: 'Kitchen sink leak', stage: 'TODO', day: '2026-12-24', ...over }),
    ),
    now,
  );
const problems = (over: Record<string, string>) => {
  const parsed = parse(over);
  return parsed.ok ? {} : parsed.problems;
};

it('knows how far an open repair is', () => {
  const open = { status: 'NEW', urgent: false, bookedFor: null };
  expect(stageOfRepair(open)).toBe('TODO');
  expect(stageOfRepair({ ...open, urgent: true })).toBe('URGENT');
  expect(stageOfRepair({ ...open, urgent: true, status: 'ASSIGNED' })).toBe('BOOKED');
  expect(stageOfRepair({ ...open, bookedFor: '2027-01-06' })).toBe('BOOKED');
  expect(stageOfRepair({ ...open, status: 'IN_PROGRESS' })).toBe('BOOKED');
});

describe('what a manager writes down about a repair', () => {
  it('is what, how far, who does it, which day and how much', () => {
    expect(
      parse({ stage: 'DONE', day: '2026-12-20', vendor: ' Keyline ', cost: '$1,120.50' }),
    ).toEqual({
      ok: true,
      data: {
        title: 'Kitchen sink leak',
        stage: 'DONE',
        day: new Date('2026-12-20T00:00:00.000Z'),
        vendor: 'Keyline',
        tenantId: null,
        costCents: 112_050,
      },
    });
  });

  it('leaves whoever does it alone where nobody was asked', () => {
    const vendor = (over: Record<string, string>) => {
      const parsed = parse(over);
      return parsed.ok && ('vendor' in parsed.data ? parsed.data.vendor : 'not asked');
    };
    expect(vendor({})).toBe('not asked');
    expect(vendor({ vendor: ' ' })).toBeNull();
    expect(vendor({ vendor: ' Keyline   Services ' })).toBe('Keyline Services');
  });

  it('has a cost only once it is done', () => {
    expect(parse({ cost: 'nonsense' })).toMatchObject({ ok: true, data: { costCents: null } });
    expect(problems({ stage: 'DONE', cost: 'nonsense' })).toEqual({
      cost: 'Enter an amount, like 120.00.',
    });
  });

  it('can wait for a day once somebody is on it', () => {
    expect(parse({ stage: 'BOOKED', day: '', vendor: 'Keyline' })).toMatchObject({
      ok: true,
      data: { stage: 'BOOKED', day: null },
    });
    expect(problems({ stage: 'BOOKED', day: '' })).toEqual({ day: 'Enter a date.' });
    expect(problems({ day: '' })).toEqual({ day: 'Enter a date.' });
  });

  it('has a day that can be true', () => {
    expect(problems({ day: '2026-12-26' })).toEqual({ day: 'This date is in the future.' });
    // East of Greenwich it can be tomorrow already.
    expect(problems({ day: '2026-12-25' })).toEqual({});
    expect(problems({ stage: 'BOOKED', day: '2026-12-22' })).toEqual({
      day: 'This date is in the past.',
    });
    expect(problems({ stage: 'BOOKED', day: '2026-12-23' })).toEqual({});
    expect(problems({ stage: 'BOOKED', day: '2028-01-06' })).toEqual({ day: 'Check the year.' });
    expect(problems({ day: '2026-02-30' })).toEqual({ day: 'Enter a date.' });
    expect(problems({ day: '0026-12-01' })).toEqual({ day: 'Enter a date.' });
  });

  it('names everything that is missing at once', () => {
    expect(problems({ title: ' ', stage: '', vendor: 'x'.repeat(81) })).toEqual({
      title: 'Say what is broken.',
      stage: 'Choose how far it is.',
      vendor: 'Use up to 80 characters.',
    });
    expect(problems({ title: 'x'.repeat(161) })).toEqual({ title: 'Use up to 160 characters.' });
  });
});
