'use client';

import { useRouter } from 'next/navigation';
import type { ReactNode } from 'react';
import {
  removeExpenseAction,
  removeIncomeAction,
  saveExpenseAction,
  saveIncomeAction,
  saveRepeatingAction,
  saveRepeatingIncomeAction,
  stopRepeatingAction,
  stopRepeatingIncomeAction,
} from '@/app/(manager)/returns/actions';
import type { ToastInput } from '@/components/ui/Toast';
import type { EntryKind } from '@/lib/expenses/entry';
import type { ExpenseView } from '@/lib/expenses/view';
import type { IncomeView } from '@/lib/income/view';
import { formatMoney } from '@/lib/ledger/statement';
import type { EntryProperty } from '@/lib/properties/places';
import type { Remove, SaveEntry } from '../look/useEntry';
import { EntryDialog, PlaceFields } from './EntryDialog';
import { EntryFields, RepeatingFields, STOPPED, stopping, type Wrong } from './fields';
import { kindOf, type EntryView, type RepeatingEntry } from './kinds';
import { Receipts, useReceipts } from './Receipts';

type Entering<View extends EntryView> = {
  entry?: View;
  /** What it is one time of, as long as there are more to come. */
  repeating?: RepeatingEntry;
  /** Opens that instead. */
  change: () => void;
  properties: EntryProperty[];
  /** What a new one is most likely for. */
  likely?: { propertyId?: string; unitId?: string };
  afterwards: (data: FormData) => ToastInput['action'];
  onClose: () => void;
};

/** Enters an expense, or puts it right. */
export function ExpenseDialog(entering: Entering<ExpenseView>) {
  const router = useRouter();
  const { save, ...receipts } = useReceipts({
    of: 'expense',
    noun: 'cost',
    given: entering.entry?.receipts,
    onSave: saveExpenseAction,
    partly: () => router.refresh(),
  });
  return (
    <AnyDialog
      {...entering}
      kind="cost"
      noun="expense"
      onSave={save}
      onRemove={removeExpenseAction}
    >
      <Receipts {...receipts} />
    </AnyDialog>
  );
}

/** The same for what came in besides the rent. */
export const IncomeDialog = (entering: Entering<IncomeView>) => (
  <AnyDialog
    {...entering}
    kind="income"
    noun="income"
    onSave={saveIncomeAction}
    onRemove={removeIncomeAction}
  />
);

function AnyDialog<Problems extends Wrong, Saved extends { saved: true }>({
  kind,
  noun,
  entry,
  repeating,
  change,
  properties,
  likely,
  onSave,
  onRemove,
  afterwards,
  onClose,
  children,
}: Entering<EntryView> & {
  kind: EntryKind;
  noun: string;
  onSave: SaveEntry<Problems, Saved>;
  onRemove: Remove;
  /** What there is to fill in besides. */
  children?: ReactNode;
}) {
  return (
    <EntryDialog<Problems, Saved>
      noun={noun}
      id={entry?.id ?? null}
      request="add"
      removing={entry && `${formatMoney(entry.amountCents)} · ${entry.date}`}
      onSave={onSave}
      onRemove={onRemove}
      afterwards={afterwards}
      onClose={onClose}
    >
      {(problems) => (
        <>
          <PlaceFields properties={properties} its={entry ?? likely} error={problems.propertyId} />
          <EntryFields
            kind={kind}
            entry={entry}
            repeating={repeating}
            change={change}
            problems={problems}
          />
          {children}
        </>
      )}
    </EntryDialog>
  );
}

/** Changes what comes back from its next time on, or stops it. */
export function RepeatingDialog({
  entry,
  properties,
  onClose,
}: {
  entry: RepeatingEntry;
  properties: EntryProperty[];
  onClose: () => void;
}) {
  const kind = kindOf(entry);
  const [save, stop] =
    kind === 'income'
      ? [saveRepeatingIncomeAction, stopRepeatingIncomeAction]
      : [saveRepeatingAction, stopRepeatingAction];
  return (
    <EntryDialog<Wrong>
      noun={`repeating ${kind}`}
      id={entry.id}
      request="add"
      removing={STOPPED}
      ending={stopping(kind)}
      onSave={save}
      onRemove={stop}
      onClose={onClose}
    >
      {(problems) => (
        <>
          <PlaceFields properties={properties} its={entry} error={problems.propertyId} />
          <RepeatingFields entry={entry} problems={problems} />
        </>
      )}
    </EntryDialog>
  );
}
