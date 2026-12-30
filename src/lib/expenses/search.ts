import type { Prisma } from '@prisma/client';
import { centsToDecimal } from '@/lib/ledger/core';
import { parseDollars } from '@/lib/ledger/payment-input';

/** Which costs, or which of the other income. */
export type EntryFilter<Category extends string> = {
  /** Of this property only; otherwise of all that aren't archived. */
  propertyId?: string;
  /** Of this home only, without those for all of its property. */
  unitId?: string;
  from: Date;
  /** Without it there is no end, not even today. */
  before?: Date;
  category?: Category;
  /** Every word of it is in the entry somewhere. */
  search?: string;
};

export const wordsOf = (search = ''): string[] => search.split(/\s+/).filter(Boolean);

/** Where a word of a search can be: in what was typed, or in one of the `others`. */
export function meaningsOf<Category extends string>(
  word: string,
  labels: Record<Category, string>,
) {
  const contains = { contains: word, mode: 'insensitive' } satisfies Prisma.StringFilter;
  const cents = parseDollars(word);
  const named = (Object.entries(labels) as [Category, string][])
    .filter(([, label]) => label.toLowerCase().includes(word.toLowerCase()))
    .map(([category]) => category);
  return {
    contains,
    others: [
      { property: { name: contains } },
      // Somebody can look for "Unit 4B" as well.
      { unit: { isImplicit: false, ...(!/^unit$/i.test(word) && { number: contains }) } },
      { category: { in: named } },
      ...(cents ? [{ amount: centsToDecimal(cents) }] : []),
    ],
  };
}
