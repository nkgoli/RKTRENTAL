'use server';

import { requireManagerRole } from '@/lib/auth/access';
import {
  ExpenseError,
  parseExpenseInput,
  parseRepeatingInput,
  type ExpenseProblems,
  type RepeatingProblems,
} from '@/lib/expenses/core';
import { saveRepeating, stopRepeating } from '@/lib/expenses/repeats';
import { removeExpense, saveExpense } from '@/lib/expenses/service';
import { startOfUtcDay } from '@/lib/ledger/core';
import { parseMortgageInput, type MortgageProblems } from '@/lib/mortgages/core';
import { MortgageError, removeMortgage, saveMortgage } from '@/lib/mortgages/service';

/** Adds an expense, or saves what changed about one. */
export async function saveExpenseAction(
  expenseId: string | null,
  data: FormData,
): Promise<{ saved: true; id: string } | { problems: ExpenseProblems; message?: string }> {
  const { organizationId } = await requireManagerRole();
  const parsed = parseExpenseInput(data);
  if (!parsed.ok) return { problems: parsed.problems };
  try {
    const id = expenseId === null ? null : String(expenseId);
    return { saved: true, id: await saveExpense(organizationId, id, parsed.data) };
  } catch (error) {
    if (error instanceof ExpenseError) return { problems: {}, message: error.message };
    throw error;
  }
}

export async function removeExpenseAction(expenseId: string): Promise<void> {
  const { organizationId } = await requireManagerRole();
  await removeExpense(organizationId, String(expenseId));
}

/** Changes a cost that repeats, from its next time on. */
export async function saveRepeatingAction(
  repeatingId: string | null,
  data: FormData,
): Promise<{ saved: true } | { problems: RepeatingProblems; message?: string }> {
  const { organizationId } = await requireManagerRole();
  const parsed = parseRepeatingInput(data, startOfUtcDay(new Date()));
  if (!parsed.ok) return { problems: parsed.problems };
  try {
    await saveRepeating(organizationId, String(repeatingId), parsed.data);
    return { saved: true };
  } catch (error) {
    if (error instanceof ExpenseError) return { problems: {}, message: error.message };
    throw error;
  }
}

export async function stopRepeatingAction(repeatingId: string): Promise<void> {
  const { organizationId } = await requireManagerRole();
  await stopRepeating(organizationId, String(repeatingId));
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
