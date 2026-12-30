import type { Books, Money } from '@/lib/money/books';
import type { MortgageView } from '@/lib/mortgages/view';
import { twelveFrom, type Ahead } from '@/lib/returns/year';

const loan = (over: Partial<MortgageView> = {}): MortgageView => ({
  id: 'loan-elm',
  propertyId: 'elm',
  propertyName: '18 Elm Street',
  lender: 'Lone Oak Bank',
  monthlyCents: 100_000,
  firstPaymentOn: '2025-11-01',
  lastPaymentOn: null,
  amountCents: null,
  rate: null,
  owedCents: null,
  term: 'Since Nov 2025',
  running: true,
  ...over,
});

/** The same rent and the same loan payment for a year from December on. */
const ahead = (rent: number, loan: number): Ahead => {
  const months = twelveFrom('2026-12');
  return {
    month: '2026-12',
    rent: Object.fromEntries(months.map((month) => [month, rent])),
    loans: Object.fromEntries(months.map((month) => [month, loan])),
    costs: {},
  };
};

/** One home, bought with a loan: December brought less than it took. */
const elm: Books = {
  id: 'elm',
  name: '18 Elm Street',
  homes: 1,
  rent: { '2025-11': 170_000, '2026-11': 180_000, '2026-12': 180_000 },
  otherIncome: {},
  costs: {
    TAXES: { '2025-11': 20_000, '2026-12': 30_000 },
    REPAIRS: { '2026-12': 75_000, '2027-01': 5_000 },
  },
  loans: { '2025-11': 100_000, '2026-11': 100_000, '2026-12': 100_000 },
  purchase: {
    purchasePriceCents: 40_000_000,
    downPaymentCents: 10_000_000,
    loanAmountCents: 30_000_000,
    mortgaged: true,
  },
  values: [],
};

/** Twelve homes, and nobody has said what they cost. */
const maple: Books = {
  id: 'maple',
  name: 'Maple Court',
  homes: 12,
  rent: { '2026-11': 2_000_000, '2026-12': 2_200_000 },
  otherIncome: {},
  costs: { INSURANCE: { '2026-12': 150_000 }, REPAIRS: { '2026-11': 40_000, '2026-12': 90_000 } },
  loans: {},
  purchase: { purchasePriceCents: null, downPaymentCents: null, loanAmountCents: null },
  values: [],
  ahead: ahead(2_200_000, 0),
};

/** Bought in October, when the deposit came, and let since November. */
export const cedar: Books = {
  id: 'cedar',
  name: 'Cedar House',
  homes: 1,
  rent: { '2026-10': 0, '2026-11': 200_000, '2026-12': 200_000 },
  otherIncome: {},
  costs: { INSURANCE: { '2026-12': 40_000 } },
  loans: { '2026-10': 90_000, '2026-11': 90_000, '2026-12': 90_000 },
  purchase: {
    purchasePriceCents: 30_000_000,
    downPaymentCents: 9_000_000,
    loanAmountCents: 21_000_000,
    mortgaged: true,
  },
  values: [],
  ahead: ahead(200_000, 90_000),
};

export const money = (over: Partial<Money> = {}): Money => ({
  places: [
    { id: 'elm', name: '18 Elm Street', homes: [] },
    {
      ...{ id: 'maple', name: 'Maple Court' },
      homes: [
        { id: 'maple-2a', name: 'Unit 2A' },
        { id: 'maple-4b', name: 'Unit 4B' },
      ],
    },
  ],
  month: '2026-12',
  first: '2025-11',
  last: '2027-01',
  books: [elm, maple],
  repeating: [],
  repeatingIncome: [],
  loans: [loan()],
  ...over,
});
