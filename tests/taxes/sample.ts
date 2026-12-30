import type { TaxBooks, TaxLoan } from '@/lib/taxes/core';

export const TODAY = '2026-12-26';

/** A home of its own, rented out since before there are records. */
export const book = (over: Partial<TaxBooks> = {}): TaxBooks => ({
  id: 'maple',
  name: 'Maple Court',
  address: '128 Maple Ave, Austin, TX 78704',
  archivedOn: null,
  rent: {},
  otherIncome: {},
  costs: {},
  other: {},
  improvements: {},
  loans: [],
  buildingCents: 33_000_000,
  rentedSince: '2020-01-10',
  ...over,
});

/** $200,000 for thirty years at 6%. */
export const loan = (over: Partial<TaxLoan> = {}): TaxLoan => ({
  id: 'loan',
  lender: 'Lone Oak Bank',
  monthlyCents: 119_910,
  firstPaymentOn: '2024-02-01',
  lastPaymentOn: null,
  amountCents: 20_000_000,
  rate: 6,
  interest: {},
  ...over,
});
