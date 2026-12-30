'use client';

import type { ReactNode } from 'react';
import {
  removeExpenseAction,
  removeIncomeAction,
  removeMortgageAction,
  removeValueAction,
  saveExpenseAction,
  saveIncomeAction,
  saveMortgageAction,
  saveRepeatingAction,
  saveRepeatingIncomeAction,
  saveValueAction,
  stopRepeatingAction,
  stopRepeatingIncomeAction,
} from '@/app/(manager)/returns/actions';
import type { EntryKind } from '@/lib/expenses/entry';
import type { ExpenseView } from '@/lib/expenses/view';
import { fullDay, monthEnd } from '@/lib/homes/look';
import type { IncomeView } from '@/lib/income/view';
import { formatMoney } from '@/lib/ledger/statement';
import { localToday } from '@/lib/local-day';
import type { MortgageProblems } from '@/lib/mortgages/core';
import type { MortgageView } from '@/lib/mortgages/view';
import type { EntryProperty } from '@/lib/properties/places';
import type { ValueProblems } from '@/lib/worth/core';
import type { ValueRow } from '@/lib/worth/service';
import { EntryForm } from '../look/EntryForm';
import type { SaveEntry } from '../look/useEntry';
import { PlaceFields, PropertyField } from '../returns/EntryDialog';
import {
  EntryFields,
  MortgageFields,
  RepeatingFields,
  STOPPED,
  stopping,
  ValueFields,
  type Wrong,
} from '../returns/fields';
import { KINDS, kindOf, type EntryView, type RepeatingEntry } from '../returns/kinds';
import { Receipts, useReceipts } from '../returns/Receipts';
import type { ToastInput } from '../ui/Toast';

/** Where to find something that was saved. */
export type Entered = { propertyId: string; day: string };

/** A home, or without one a whole property. */
export type Place = { propertyId: string; unitId: string | null };

type Common = {
  properties: EntryProperty[];
  /** The panel is about this one. */
  propertyId?: string;
  /** A way to what was saved, when it can't be seen from here. */
  elsewhere: (entered: Entered) => ToastInput['action'];
  /** Something was saved, but the form is still needed. */
  changed: () => void;
  done: () => void;
  cancel: () => void;
};

type Entering<View extends EntryView> = Common & {
  entry?: View;
  /** What it is one time of, as long as there are more to come. */
  repeating?: RepeatingEntry;
  /** Opens that instead. */
  change?: () => void;
  /** The one that is shown: a new one is most likely from it. */
  month: string;
  /** All that a new one can be for. */
  place?: Place;
};

/** A cost that is written down, put right or removed. */
export function CostForm(entering: Entering<ExpenseView>) {
  const { save, ...receipts } = useReceipts({
    of: 'expense',
    noun: 'cost',
    given: entering.entry?.receipts,
    onSave: saveExpenseAction,
    partly: entering.changed,
  });
  return (
    <AnyForm {...entering} kind="cost" onSave={save} onRemove={removeExpenseAction}>
      <Receipts {...receipts} />
    </AnyForm>
  );
}

/** The same for what came in besides the rent. */
export const IncomeForm = (entering: Entering<IncomeView>) => (
  <AnyForm {...entering} kind="income" onSave={saveIncomeAction} onRemove={removeIncomeAction} />
);

function AnyForm<Problems extends Wrong>({
  kind,
  entry,
  month,
  place,
  properties,
  propertyId,
  repeating,
  change,
  elsewhere,
  onSave,
  onRemove,
  done,
  cancel,
  children,
}: Entering<EntryView> & {
  kind: EntryKind;
  onSave: SaveEntry<Problems>;
  onRemove: (id: string) => Promise<void>;
  /** What there is to fill in besides. */
  children?: ReactNode;
}) {
  const today = localToday();
  return (
    <EntryForm<Problems>
      noun={kind}
      id={entry?.id ?? null}
      removing={entry && `${formatMoney(entry.amountCents)} · ${fullDay(entry.day)}`}
      onSave={onSave}
      onRemove={onRemove}
      afterwards={(data) =>
        elsewhere({
          propertyId: String(data.get('propertyId')),
          day: String(data.get(KINDS[kind].day)),
        })
      }
      done={done}
      cancel={cancel}
    >
      {(problems) => (
        <>
          {place ? (
            <>
              <input type="hidden" name="propertyId" value={place.propertyId} />
              <input type="hidden" name="unitId" value={place.unitId ?? ''} />
            </>
          ) : (
            <PlaceFields
              properties={properties}
              its={entry}
              within={entry ? undefined : propertyId}
              error={problems.propertyId}
            />
          )}
          <EntryFields
            kind={kind}
            entry={entry}
            day={today.startsWith(month) ? today : monthEnd(`${month}-01`, 0)}
            repeating={repeating}
            change={change}
            problems={problems}
          />
          {children}
        </>
      )}
    </EntryForm>
  );
}

/** What comes back: it changes from its next time on, or stops. */
export function RepeatingForm({
  entry,
  properties,
  done,
  cancel,
}: Common & { entry: RepeatingEntry }) {
  const kind = kindOf(entry);
  const [save, stop] =
    kind === 'income'
      ? [saveRepeatingIncomeAction, stopRepeatingIncomeAction]
      : [saveRepeatingAction, stopRepeatingAction];
  return (
    <EntryForm<Wrong>
      noun={kind}
      title={`Repeating ${kind}`}
      id={entry.id}
      removing={STOPPED}
      ending={stopping(kind)}
      onSave={save}
      onRemove={stop}
      done={done}
      cancel={cancel}
    >
      {(problems) => (
        <>
          <PlaceFields properties={properties} its={entry} error={problems.propertyId} />
          <RepeatingFields entry={entry} problems={problems} />
        </>
      )}
    </EntryForm>
  );
}

/** A loan, and what is paid on it every month. */
export function LoanForm({
  loan,
  properties,
  propertyId,
  done,
  cancel,
}: Common & { loan?: MortgageView }) {
  const its = loan?.propertyId ?? propertyId;
  return (
    <EntryForm<MortgageProblems>
      noun="loan"
      id={loan?.id ?? null}
      removing="Past months no longer count its payments either."
      onSave={saveMortgageAction}
      onRemove={removeMortgageAction}
      done={done}
      cancel={cancel}
    >
      {(problems) => (
        <>
          {its && its === propertyId ? (
            <input type="hidden" name="propertyId" value={its} />
          ) : (
            <PropertyField
              properties={loan ? [{ id: loan.propertyId, name: loan.propertyName }] : properties}
              error={problems.propertyId}
            />
          )}
          <MortgageFields mortgage={loan} problems={problems} />
        </>
      )}
    </EntryForm>
  );
}

/** What a property is worth, by an appraisal or a guess of their own. */
export function ValueForm({
  value,
  properties,
  propertyId,
  done,
  cancel,
}: Common & { value?: ValueRow }) {
  return (
    <EntryForm<ValueProblems>
      noun="value"
      title="Edit value"
      id={value?.id ?? null}
      removing={value && `${formatMoney(value.cents)} · ${fullDay(value.on)}`}
      onSave={saveValueAction}
      onRemove={removeValueAction}
      done={done}
      cancel={cancel}
    >
      {(problems) => (
        <>
          {propertyId ? (
            <input type="hidden" name="propertyId" value={propertyId} />
          ) : (
            <PropertyField properties={properties} error={problems.propertyId} />
          )}
          <ValueFields value={value} problems={problems} />
        </>
      )}
    </EntryForm>
  );
}
