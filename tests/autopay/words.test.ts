import { expect, it } from 'vitest';
import { agreement, autopayTerms, settingsPath, type Agreed } from '@/lib/autopay/words';

const bank: Agreed = {
  daysBefore: 0,
  shareCents: null,
  upToCents: 185_000,
  method: { type: 'ach', last4: '6789', funding: null },
  feeRate: 290,
};
const card = { type: 'card', last4: '4242', funding: 'credit' } as const;

it.each<[Partial<Agreed>, string]>([
  [
    {},
    'You let Harbor Homes take your rent from your bank account ••••6789 each month, on the day it is due, up to $1,850, until you turn autopay off.',
  ],
  [
    { daysBefore: 1, method: card },
    'You let Harbor Homes take your rent from your card ••••4242 each month, 1 day before it is due, up to $1,850 plus a 2.9% card fee, until you turn autopay off.',
  ],
  // In Oklahoma it is less, and there is none for a debit card, or where the landlord pays it.
  [
    { method: card, feeRate: 200 },
    'You let Harbor Homes take your rent from your card ••••4242 each month, on the day it is due, up to $1,850 plus a 2% card fee, until you turn autopay off.',
  ],
  ...[{ method: { ...card, funding: 'debit' } }, { method: card, feeRate: 0 }].map(
    (change): [Partial<Agreed>, string] => [
      change,
      'You let Harbor Homes take your rent from your card ••••4242 each month, on the day it is due, up to $1,850, until you turn autopay off.',
    ],
  ),
  // A part is a limit by itself.
  [
    { daysBefore: 3, shareCents: 92_500, upToCents: 92_500 },
    'You let Harbor Homes take $925 of the rent from your bank account ••••6789 each month, 3 days before it is due, until you turn autopay off.',
  ],
  [
    { shareCents: 92_500, upToCents: 92_500, method: { ...card, last4: null } },
    'You let Harbor Homes take $925 of the rent from your card each month, on the day it is due, plus a 2.9% card fee, until you turn autopay off.',
  ],
])('says what a tenant agrees to: %j', (change, said) => {
  expect(agreement('Harbor Homes', { ...bank, ...change })).toBe(said);
});

it.each([
  [0, null, 'On the due day'],
  [1, null, '1 day early'],
  [5, null, '5 days early'],
  [0, 92_500, '$925 on the due day'],
  [3, 92_550, '$925.50, 3 days early'],
])('has it in short: %j days early, a part of %j', (daysBefore, shareCents, said) => {
  expect(autopayTerms({ daysBefore, shareCents })).toBe(said);
});

it('is set on a page of its own for each home', () => {
  expect(settingsPath('unit-1')).toBe('/pay/autopay?home=unit-1');
});
