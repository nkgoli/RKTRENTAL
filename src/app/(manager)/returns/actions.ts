'use server';

import { requireManagerRole } from '@/lib/auth/access';
import { parseExpenseInput, type ExpenseProblems } from '@/lib/expenses/core';
import { ExpenseError, removeExpense, saveExpense } from '@/lib/expenses/service';
import { parseMortgageInput, type MortgageProblems } from '@/lib/mortgages/core';
import { MortgageError, removeMortgage, saveMortgage } from '@/lib/mortgages/service';

/** Adds an expense, or saves what changed about one. */
export async function saveExpenseAction(
  expenseId: string | null,
  data: FormData,
): Promise<{ saved: true } | { problems: ExpenseProblems; message?: string }> {
  const { organizationId } = await requireManagerRole();
  const parsed = parseExpenseInput(data);
  if (!parsed.ok) return { problems: parsed.problems };
  try {
    await saveExpense(organizationId, expenseId === null ? null : String(expenseId), parsed.data);
    return { saved: true };
  } catch (error) {
    if (error instanceof ExpenseError) return { problems: {}, message: error.message };
    throw error;
  }
}

export async function removeExpenseAction(expenseId: string): Promise<void> {
  const { organizationId } = await requireManagerRole();
  await removeExpense(organizationId, String(expenseId));
}

/** Adds a mortgage, or saves what changed about one. */
export async function saveMortgageAction(
  mortgageId: string | null,
  data: FormData,
): Promise<{ saved: true } | { problems: MortgageProblems; message?: string }> {
  const { organizationId } = await requireManagerRole();
  const propertyId = String(data.get('propertyId') ?? '');
  const parsed = parseMortgageInput(data);
  const nowhere = propertyId ? {} : { propertyId: 'Choose a property.' };
  if (!parsed.ok || nowhere.propertyId)
    return { problems: { ...nowhere, ...(parsed.ok ? {} : parsed.problems) } };
  try {
    await saveMortgage(
      organizationId,
      mortgageId === null ? null : String(mortgageId),
      propertyId,
      parsed.data,
    );
    return { saved: true };
  } catch (error) {
    if (error instanceof MortgageError) return { problems: {}, message: error.message };
    throw error;
  }
}

export async function removeMortgageAction(mortgageId: string): Promise<void> {
  const { organizationId } = await requireManagerRole();
  await removeMortgage(organizationId, String(mortgageId));
}
