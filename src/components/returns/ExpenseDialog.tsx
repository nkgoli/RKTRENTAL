'use client';

import { useRouter } from 'next/navigation';
import {
  removeExpenseAction,
  saveExpenseAction,
  saveRepeatingAction,
  stopRepeatingAction,
} from '@/app/(manager)/returns/actions';
import type { ToastInput } from '@/components/ui/Toast';
import type { ExpenseView, RepeatingView } from '@/lib/expenses/view';
import { formatMoney } from '@/lib/ledger/statement';
import type { EntryProperty } from '@/lib/properties/places';
import { EntryDialog, PlaceFields } from './EntryDialog';
import { ExpenseFields, RepeatingFields, STOPPED, STOPPING } from './fields';
import { Receipts, useReceipts } from './Receipts';

/** Enters an expense, or puts it right. */
export function ExpenseDialog({
  expense,
  repeating,
  change,
  properties,
  likely,
  afterwards,
  onClose,
}: {
  expense?: ExpenseView;
  /** What it is one time of, as long as there are more to come. */
  repeating?: RepeatingView;
  /** Opens that instead. */
  change: () => void;
  properties: EntryProperty[];
  /** What a new expense is most likely for. */
  likely?: { propertyId?: string; unitId?: string };
  afterwards: (data: FormData) => ToastInput['action'];
  onClose: () => void;
}) {
  const router = useRouter();
  const { save, ...receipts } = useReceipts({
    of: 'expense',
    noun: 'cost',
    given: expense?.receipts,
    onSave: saveExpenseAction,
    partly: () => router.refresh(),
  });
  return (
    <EntryDialog
      noun="expense"
      id={expense?.id ?? null}
      request="add"
      removing={expense && `${formatMoney(expense.amountCents)} · ${expense.date}`}
      onSave={save}
      onRemove={removeExpenseAction}
      afterwards={afterwards}
      onClose={onClose}
    >
      {(problems) => (
        <>
          <PlaceFields
            properties={properties}
            its={expense ?? likely}
            error={problems.propertyId}
          />
          <ExpenseFields
            expense={expense}
            repeating={repeating}
            change={change}
            problems={problems}
          />
          <Receipts {...receipts} />
        </>
      )}
    </EntryDialog>
  );
}

/** Changes a cost from its next time on, or stops it. */
export function RepeatingDialog({
  cost,
  properties,
  onClose,
}: {
  cost: RepeatingView;
  properties: EntryProperty[];
  onClose: () => void;
}) {
  return (
    <EntryDialog
      noun="repeating cost"
      id={cost.id}
      request="add"
      removing={STOPPED}
      ending={STOPPING}
      onSave={saveRepeatingAction}
      onRemove={stopRepeatingAction}
      onClose={onClose}
    >
      {(problems) => (
        <>
          <PlaceFields properties={properties} its={cost} error={problems.propertyId} />
          <RepeatingFields cost={cost} problems={problems} />
        </>
      )}
    </EntryDialog>
  );
}
