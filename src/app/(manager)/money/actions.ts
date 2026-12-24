'use server';

import { requireManagerRole } from '@/lib/auth/access';
import { expenseCategoryFrom } from '@/lib/expenses/core';
import type { Money, Span } from '@/lib/money/books';
import { loadCosts, type Costs } from '@/lib/money/costs';
import { loadMoney } from '@/lib/money/load';

/** The books as they stand now, after something was saved. */
export async function loadMoneyAction(): Promise<Money> {
  const { organizationId } = await requireManagerRole();
  return loadMoney(organizationId);
}

/** The costs behind one of the sums. */
export async function loadCostsAction(
  propertyId: string | null,
  category: string,
  span: Span,
): Promise<Costs> {
  const { organizationId } = await requireManagerRole();
  const kind = expenseCategoryFrom(category);
  if (!kind || !/^\d{4}(-(0[1-9]|1[0-2]))?$/.test(String(span))) return { costs: [], more: false };
  return loadCosts(organizationId, {
    propertyId: propertyId === null ? undefined : String(propertyId),
    kind,
    span,
  });
}
