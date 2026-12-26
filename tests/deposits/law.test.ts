import { describe, expect, it } from 'vitest';
import { demandOf, dueBy, periodFor, periodOf } from '@/lib/deposits/law';
import { STATE_LAW } from '@/lib/lease-create/state-law';

const d = (day: string) => new Date(`${day}T00:00:00.000Z`);
const day = (date: Date | null) => date && date.toISOString().slice(0, 10);
const plain = { claims: false, monthly: false };
const claims = { claims: true, monthly: false };
const due = (within: string | null, last: string, which = plain) =>
  day(dueBy(within, d(last), which));

describe('until when a deposit goes back', () => {
  it.each([
    ['30 days', '2026-12-31', '2027-01-30'],
    ['1 day', '2026-12-31', '2027-01-01'],
    ['thirty (30) days', '2026-12-31', '2027-01-30'],
    ['30 calendar days', '2026-12-31', '2027-01-30'],
    ['a 45-day period', '2026-12-31', '2027-02-14'],
    ['2 weeks', '2026-12-31', '2027-01-14'],
    ['Twenty-one days', '2026-12-31', '2027-01-21'],
    ['forty-five days', '2026-12-31', '2027-02-14'],
    // A month later is the same day, or the last there is.
    ['one month', '2026-12-15', '2027-01-15'],
    ['one month', '2027-01-31', '2027-02-28'],
    ['a month', '2026-12-31', '2027-01-31'],
    // Thursday, December 31: without two weekends and a half.
    ['14 business days', '2026-12-31', '2027-01-20'],
    ['5 working days', '2026-12-26', '2027-01-01'],
    ['the time the law requires', '2026-12-31', null],
    [null, '2026-12-31', null],
  ])('%s after %s', (within, last, expected) => {
    expect(due(within, last)).toBe(expected);
  });

  it('is longer where something comes off it', () => {
    const florida = '15 days (30 days if Landlord makes deductions)';
    expect(periodFor(florida, plain)).toBe('15 days');
    expect(periodFor(florida, claims)).toBe('30 days');
    expect(due(florida, '2026-12-31')).toBe('2027-01-15');
    expect(due(florida, '2026-12-31', claims)).toBe('2027-01-30');
  });

  it('is shorter where the lease went on from month to month', () => {
    const maine = '30 days (21 days if this lease is month to month by then)';
    expect(periodFor(maine, claims)).toBe('30 days');
    expect(periodFor(maine, { claims: true, monthly: true })).toBe('21 days');
  });

  it('goes by the usual time where another one depends on something else', () => {
    const virginia = '60 days (sooner if the law requires)';
    expect(periodFor(virginia, { claims: true, monthly: true })).toBe('60 days');
    expect(periodFor('30 days (or as agreed)', claims)).toBe('30 days');
  });

  it('is what the lease says, and else what the state does', () => {
    expect(periodOf('21 days', 'TX')).toBe('21 days');
    expect(periodOf('the time the law requires', 'TX')).toBe('30 days');
    expect(periodOf(null, 'Texas')).toBe('30 days');
    expect(periodOf(null, 'KY')).toBeNull();
    expect(periodOf(null, null)).toBeNull();
  });

  it('is understood for every state whose law names a time', () => {
    const known = Object.entries(STATE_LAW).filter(
      ([, { rules }]) => rules.deposit_return_period !== undefined,
    );
    expect(known.length).toBeGreaterThan(45);
    for (const [state, { rules }] of known)
      for (const which of [plain, claims, { claims: false, monthly: true }]) {
        const until = dueBy(periodOf(null, state), d('2026-12-31'), which);
        expect(until, `${state}: ${rules.deposit_return_period?.value}`).not.toBeNull();
        expect(until!.getTime()).toBeGreaterThanOrEqual(d('2027-01-10').getTime());
        expect(until!.getTime()).toBeLessThanOrEqual(d('2027-03-01').getTime());
      }
  });
});

describe('what a state wants in the letter', () => {
  it('has the words of Florida, with the amount and where to object', () => {
    const { words, send, loud, sworn } = demandOf('Florida');
    const text = words!({ claim: '$240.00', address: '9 Cedar Row, Miami, FL 33101' });
    expect(text).toContain(
      'a claim for damages in the amount of $240.00 upon your security deposit',
    );
    expect(text).toContain('within 15 days from the time you receive this notice');
    expect(text).toMatch(/must be sent to 9 Cedar Row, Miami, FL 33101\.$/);
    expect([send, loud, sworn]).toEqual(['Certified mail', undefined, undefined]);
  });

  it('has the sentence of Michigan in large type, and the oath of Massachusetts', () => {
    const { words, loud } = demandOf('MI');
    expect(words!({ claim: '', address: '' })).toBe(
      'You must respond to this notice by mail within 7 days after receipt of same, otherwise you will forfeit the amount claimed for damages.',
    );
    expect(loud).toBe(true);
    expect(demandOf('MA').sworn).toBe('Signed under the pains and penalties of perjury.');
  });

  it('is nothing else anywhere else', () => {
    expect(demandOf('TX')).toEqual({});
    expect(demandOf(null)).toEqual({});
  });
});
