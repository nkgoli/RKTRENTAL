'use server';

import { requireArea } from '@/lib/auth/access';
import {
  ExpenseError,
  parseExpenseInput,
  parseRepeatingInput,
  type ExpenseProblems,
  type RepeatingProblems,
} from '@/lib/expenses/core';
import { saveRepeating, stopRepeating } from '@/lib/expenses/repeats';
import { removeExpense, saveExpense } from '@/lib/expenses/service';
import {
  IncomeError,
  parseIncomeInput,
  parseRepeatingIncomeInput,
  type IncomeProblems,
  type RepeatingIncomeProblems,
} from '@/lib/income/core';
import { saveRepeatingIncome, stopRepeatingIncome } from '@/lib/income/repeats';
import { removeIncome, saveIncome } from '@/lib/income/service';
import { startOfUtcDay } from '@/lib/ledger/core';
import { parseMortgageInput, type MortgageProblems } from '@/lib/mortgages/core';
import { MortgageError, removeMortgage, saveMortgage } from '@/lib/mortgages/service';
import { todayIn } from '@/lib/reader-day';
import { parseValueInput, ValueError, type ValueProblems } from '@/lib/worth/core';
import { removeValue, saveValue } from '@/lib/worth/service';

/** Adds an expense, or saves what changed about one. */
export async function saveExpenseAction(
  expenseId: string | null,
  data: FormData,
): Promise<{ saved: true; id: string } | { problems: ExpenseProblems; message?: string }> {
  const { organizationId } = await requireArea('MONEY');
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
  const { organizationId } = await requireArea('MONEY');
  await removeExpense(organizationId, String(expenseId));
}

/** Changes a cost that repeats, from its next time on. */
export async function saveRepeatingAction(
  repeatingId: string | null,
  data: FormData,
): Promise<{ saved: true } | { problems: RepeatingProblems; message?: string }> {
  const { organizationId } = await requireArea('MONEY');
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
  const { organizationId } = await requireArea('MONEY');
  await stopRepeating(organizationId, String(repeatingId));
}

/** Adds what came in besides the rent, or saves what changed about it. */
export async function saveIncomeAction(
  incomeId: string | null,
  data: FormData,
): Promise<{ saved: true } | { problems: IncomeProblems; message?: string }> {
  const { organizationId } = await requireArea('MONEY');
  const parsed = parseIncomeInput(data);
  if (!parsed.ok) return { problems: parsed.problems };
  try {
    await saveIncome(organizationId, incomeId === null ? null : String(incomeId), parsed.data);
    return { saved: true };
  } catch (error) {
    if (error instanceof IncomeError) return { problems: {}, message: error.message };
    throw error;
  }
}

export async function removeIncomeAction(incomeId: string): Promise<void> {
  const { organizationId } = await requireArea('MONEY');
  await removeIncome(organizationId, String(incomeId));
}

/** Changes income that repeats, from its next time on. */
export async function saveRepeatingIncomeAction(
  repeatingId: string | null,
  data: FormData,
): Promise<{ saved: true } | { problems: RepeatingIncomeProblems; message?: string }> {
  const { organizationId } = await requireArea('MONEY');
  const parsed = parseRepeatingIncomeInput(data, startOfUtcDay(new Date()));
  if (!parsed.ok) return { problems: parsed.problems };
  try {
    await saveRepeatingIncome(organizationId, String(repeatingId), parsed.data);
    return { saved: true };
  } catch (error) {
    if (error instanceof IncomeError) return { problems: {}, message: error.message };
    throw error;
  }
}

export async function stopRepeatingIncomeAction(repeatingId: string): Promise<void> {
  const { organizationId } = await requireArea('MONEY');
  await stopRepeatingIncome(organizationId, String(repeatingId));
}

/** Adds a mortgage, or saves what changed about one. */
export async function saveMortgageAction(
  mortgageId: string | null,
  data: FormData,
): Promise<{ saved: true } | { problems: MortgageProblems; message?: string }> {
  const { organizationId } = await requireArea('MONEY');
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
  const { organizationId } = await requireArea('MONEY');
  await removeMortgage(organizationId, String(mortgageId));
}

/** Enters what a property is worth, or saves what changed about a value. */
export async function saveValueAction(
  valueId: string | null,
  data: FormData,
): Promise<{ saved: true } | { problems: ValueProblems; message?: string }> {
  const { organizationId, zone } = await requireArea('MONEY');
  const propertyId = String(data.get('propertyId') ?? '');
  const parsed = parseValueInput(data, todayIn(zone));
  const nowhere = propertyId ? {} : { propertyId: 'Choose a property.' };
  if (!parsed.ok || nowhere.propertyId)
    return { problems: { ...nowhere, ...(parsed.ok ? {} : parsed.problems) } };
  try {
    const id = valueId === null ? null : String(valueId);
    await saveValue(organizationId, id, propertyId, parsed.data);
    return { saved: true };
  } catch (error) {
    if (error instanceof ValueError)
      return { problems: error.problems, message: error.message || undefined };
    throw error;
  }
}

export async function removeValueAction(valueId: string): Promise<void> {
  const { organizationId } = await requireArea('MONEY');
  await removeValue(organizationId, String(valueId));
}
