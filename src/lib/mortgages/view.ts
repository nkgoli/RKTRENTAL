import { isRunning, owedOn } from '@/lib/mortgages/core';
import type { MortgageRow } from '@/lib/mortgages/service';
import { formatMonth } from '@/lib/properties/format';

/** A mortgage as the browser gets it. */
export type MortgageView = {
  id: string;
  propertyId: string;
  propertyName: string;
  lender: string | null;
  monthlyCents: number;
  /** YYYY-MM-DD */
  firstPaymentOn: string | null;
  lastPaymentOn: string | null;
  amountCents: number | null;
  /** A year, in percent. */
  rate: number | null;
  /** What is still to be paid back. Null when not enough is known. */
  owedCents: number | null;
  /** "Since Mar 2022", "Mar 2019 – Feb 2024" */
  term: string;
  running: boolean;
};

const day = (date: Date | null) => date?.toISOString().slice(0, 10) ?? null;

function termOf({ firstPaymentOn: first, lastPaymentOn: last }: MortgageRow): string {
  if (!last) return first ? `Since ${formatMonth(first)}` : '';
  return first ? `${formatMonth(first)} – ${formatMonth(last)}` : `Until ${formatMonth(last)}`;
}

/** By property, in the order they are given. */
export function mortgageViews(
  mortgages: MortgageRow[],
  properties: readonly { id: string; name: string }[],
  now: Date,
): MortgageView[] {
  return properties.flatMap(({ id, name }) =>
    mortgages
      .filter(({ propertyId }) => propertyId === id)
      .map((mortgage) => ({
        ...mortgage,
        propertyName: name,
        firstPaymentOn: day(mortgage.firstPaymentOn),
        lastPaymentOn: day(mortgage.lastPaymentOn),
        owedCents: owedOn(mortgage, now),
        term: termOf(mortgage),
        running: isRunning(mortgage, now),
      })),
  );
}
