import { toCents } from '@/lib/ledger/core';
import { readPropertyRoiInputs } from '@/lib/properties/roi-inputs';
import type { Purchase } from './core';

type Amount = { toString(): string } | null;
const cents = (amount: Amount) => (amount === null ? null : toCents(amount));

/** What is known about buying a property. A down payment in percent says how much was borrowed. */
export function purchaseOf(property: {
  purchasePrice: Amount;
  downPayment: Amount;
  loanAmount: Amount;
  roiInputs: unknown;
}): Required<Omit<Purchase, 'mortgaged'>> {
  const price = cents(property.purchasePrice);
  const percent = readPropertyRoiInputs(property).input.financing?.downPaymentPercent;
  return {
    purchasePriceCents: price,
    downPaymentCents: cents(property.downPayment),
    loanAmountCents:
      cents(property.loanAmount) ??
      (price !== null && percent !== undefined
        ? Math.round(price * (1 - Math.min(percent, 100) / 100))
        : null),
  };
}
