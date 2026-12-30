'use server';

import { requireArea } from '@/lib/auth/access';
import { expenseCategoryFrom } from '@/lib/expenses/core';
import type { ExpenseView } from '@/lib/expenses/view';
import { incomeCategoryFrom } from '@/lib/income/core';
import type { IncomeView } from '@/lib/income/view';
import type { Money, Span } from '@/lib/money/books';
import { loadCosts, loadOtherIncome, type Entries } from '@/lib/money/entries';
import { loadMoney } from '@/lib/money/load';

/** The books as they stand now, after something was saved. */
export async function loadMoneyAction(): Promise<Money> {
  const { organizationId } = await requireArea('MONEY');
  return loadMoney(organizationId);
}

/** What is behind one of the sums, if there is such a kind and time. */
const asked = <Kind>(propertyId: string | null, kind: Kind | null, span: Span) =>
  kind && /^\d{4}(-(0[1-9]|1[0-2]))?$/.test(String(span))
    ? { propertyId: propertyId === null ? undefined : String(propertyId), kind, span }
    : null;

/** The costs behind one of the sums. */
export async function loadCostsAction(
  propertyId: string | null,
  category: string,
  span: Span,
): Promise<Entries<ExpenseView>> {
  const { organizationId } = await requireArea('MONEY');
  const behind = asked(propertyId, expenseCategoryFrom(category), span);
  return behind ? loadCosts(organizationId, behind) : { entries: [], more: false };
}

/** The other income behind one of them. */
export async function loadIncomeAction(
  propertyId: string | null,
  category: string,
  span: Span,
): Promise<Entries<IncomeView>> {
  const { organizationId } = await requireArea('MONEY');
  const behind = asked(propertyId, incomeCategoryFrom(category), span);
  return behind ? loadOtherIncome(organizationId, behind) : { entries: [], more: false };
}
