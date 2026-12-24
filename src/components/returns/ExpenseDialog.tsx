'use client';

import { removeExpenseAction, saveExpenseAction } from '@/app/(manager)/returns/actions';
import type { ToastInput } from '@/components/ui/Toast';
import type { ExpenseView } from '@/lib/expenses/view';
import { formatMoney } from '@/lib/ledger/statement';
import { EntryDialog, PropertyField, type EntryProperty } from './EntryDialog';
import { ExpenseFields } from './fields';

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
          <ExpenseFields expense={expense} problems={problems} />
        </>
      )}
    </EntryDialog>
  );
}
