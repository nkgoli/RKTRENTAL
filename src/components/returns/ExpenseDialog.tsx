'use client';

import { useState } from 'react';
import { removeExpenseAction, saveExpenseAction } from '@/app/(manager)/returns/actions';
import { Field, FormRow, Input, Select } from '@/components/ui';
import type { ToastInput } from '@/components/ui/Toast';
import { EXPENSE_CATEGORIES, EXPENSE_CATEGORY_LABELS } from '@/lib/expenses/core';
import { formatMoney } from '@/lib/ledger/statement';
import { localToday } from '@/lib/local-day';
import { EntryDialog, PropertyField, type EntryProperty } from './EntryDialog';
import type { ExpenseView } from './expense-view';

/** Enters an expense, or puts it right. */
export function ExpenseDialog({
  expense,
  properties,
  propertyId,
  afterwards,
  onClose,
}: {
  expense?: ExpenseView;
  properties: EntryProperty[];
  /** The one a new expense is most likely for. */
  propertyId?: string;
  afterwards: (data: FormData) => ToastInput['action'];
  onClose: () => void;
}) {
  const [today] = useState(() => localToday());
  return (
    <EntryDialog
      noun="expense"
      id={expense?.id ?? null}
      request="add"
      removing={expense && `${formatMoney(expense.amountCents)} · ${expense.date}`}
      onSave={saveExpenseAction}
      onRemove={removeExpenseAction}
      afterwards={afterwards}
      onClose={onClose}
    >
      {(problems) => (
        <>
          <PropertyField
            properties={properties}
            chosen={expense?.propertyId ?? propertyId}
            error={problems.propertyId}
          />
          <Field label="Category" error={problems.category}>
            <Select name="category" defaultValue={expense?.category ?? ''} required>
              <option value="" disabled>
                Choose a category
              </option>
              {EXPENSE_CATEGORIES.map((category) => (
                <option key={category} value={category}>
                  {EXPENSE_CATEGORY_LABELS[category]}
                </option>
              ))}
            </Select>
          </Field>
          <FormRow>
            <Field label="Amount" error={problems.amount}>
              <Input
                name="amount"
                inputMode="decimal"
                placeholder="250.00"
                autoComplete="off"
                defaultValue={expense ? formatMoney(expense.amountCents).slice(1) : ''}
                required
              />
            </Field>
            <Field label="Date" error={problems.occurredOn}>
              <Input name="occurredOn" type="date" defaultValue={expense?.day ?? today} required />
            </Field>
          </FormRow>
          <Field label="Vendor" optional error={problems.vendor}>
            <Input
              name="vendor"
              autoComplete="off"
              maxLength={80}
              defaultValue={expense?.vendor ?? ''}
            />
          </Field>
          <Field label="Description" optional error={problems.description}>
            <Input
              name="description"
              autoComplete="off"
              maxLength={500}
              defaultValue={expense?.description ?? ''}
            />
          </Field>
        </>
      )}
    </EntryDialog>
  );
}
