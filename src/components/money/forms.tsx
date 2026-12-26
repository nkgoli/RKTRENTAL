'use client';

import type { ReactNode } from 'react';
import {
  removeExpenseAction,
  removeMortgageAction,
  saveMortgageAction,
  saveRepeatingAction,
  stopRepeatingAction,
} from '@/app/(manager)/returns/actions';
import type { ExpenseProblems, RepeatingProblems } from '@/lib/expenses/core';
import type { ExpenseView, RepeatingView } from '@/lib/expenses/view';
import { fullDay, monthEnd } from '@/lib/homes/look';
import { formatMoney } from '@/lib/ledger/statement';
import { localToday } from '@/lib/local-day';
import type { MortgageProblems } from '@/lib/mortgages/core';
import type { MortgageView } from '@/lib/mortgages/view';
import look from '../look/look.module.css';
import { useEntry, type Ending, type SaveEntry } from '../look/useEntry';
import { PropertyField, type EntryProperty } from '../returns/EntryDialog';
import {
  ExpenseFields,
  MortgageFields,
  RepeatingFields,
  STOPPED,
  STOPPING,
} from '../returns/fields';
import { Receipts, useReceipts } from '../returns/Receipts';
import { Alert, ConfirmDialog, useToast } from '../ui';
import type { ToastInput } from '../ui/Toast';
import { cx } from '../ui/cx';

/** Where to find something that was saved. */
export type Entered = { propertyId: string; month: string };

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

/** A cost that is written down, put right or removed. */
export function CostForm({
  cost,
  month,
  properties,
  propertyId,
  repeating,
  change,
  elsewhere,
  changed,
  done,
  cancel,
}: Common & {
  cost?: ExpenseView;
  /** What it is one time of, as long as there are more to come. */
  repeating?: RepeatingView;
  /** Opens that instead. */
  change: () => void;
  /** The one that is shown: a new cost is most likely from it. */
  month: string;
}) {
  const today = localToday();
  const { save, ...receipts } = useReceipts(cost?.receipts, changed);
  return (
    <EntryForm<ExpenseProblems>
      noun="cost"
      id={cost?.id ?? null}
      removing={cost && `${formatMoney(cost.amountCents)} · ${fullDay(cost.day)}`}
      onSave={save}
      onRemove={removeExpenseAction}
      afterwards={(data) =>
        elsewhere({
          propertyId: String(data.get('propertyId')),
          month: String(data.get('occurredOn')).slice(0, 7),
        })
      }
      done={done}
      cancel={cancel}
    >
      {(problems) => (
        <>
          {cost || !propertyId ? (
            <PropertyField
              properties={properties}
              chosen={cost?.propertyId}
              error={problems.propertyId}
            />
          ) : (
            <input type="hidden" name="propertyId" value={propertyId} />
          )}
          <ExpenseFields
            expense={cost}
            day={today.startsWith(month) ? today : monthEnd(`${month}-01`, 0)}
            repeating={repeating}
            change={change}
            problems={problems}
          />
          <Receipts {...receipts} />
        </>
      )}
    </EntryForm>
  );
}

/** A cost that comes back: it changes from its next time on, or stops. */
export function RepeatingForm({
  cost,
  properties,
  done,
  cancel,
}: Common & { cost: RepeatingView }) {
  return (
    <EntryForm<RepeatingProblems>
      noun="cost"
      title="Repeating cost"
      id={cost.id}
      removing={STOPPED}
      ending={STOPPING}
      onSave={saveRepeatingAction}
      onRemove={stopRepeatingAction}
      done={done}
      cancel={cancel}
    >
      {(problems) => (
        <>
          <PropertyField
            properties={properties}
            chosen={cost.propertyId}
            error={problems.propertyId}
          />
          <RepeatingFields cost={cost} problems={problems} />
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

function EntryForm<Problems extends object>({
  noun,
  title = noun[0].toUpperCase() + noun.slice(1),
  id,
  removing,
  ending,
  onSave,
  onRemove,
  afterwards,
  done,
  cancel,
  children,
}: {
  noun: 'cost' | 'loan';
  /** Over one that is there already. */
  title?: string;
  /** Null for a new one. */
  id: string | null;
  /** Said before it is removed. */
  removing?: string;
  ending?: Ending;
  onSave: SaveEntry<Problems>;
  onRemove: (id: string) => Promise<void>;
  afterwards?: (data: FormData) => ToastInput['action'];
  done: () => void;
  cancel: () => void;
  children: (problems: Partial<Problems>) => ReactNode;
}) {
  const toast = useToast();
  const Noun = noun[0].toUpperCase() + noun.slice(1);
  const { form, problems, message, pending, words, asking, setAsking, save, remove } = useEntry({
    noun,
    id,
    onSave,
    onRemove,
    ending,
    onSaved: (data) => {
      toast.success(`${Noun} ${id ? 'saved' : 'added'}`, afterwards?.(data));
      done();
    },
    onRemoved: (words) => {
      toast.success(words.done);
      done();
    },
  });
  return (
    <form
      ref={form}
      className={look.form}
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        save(new FormData(event.currentTarget));
      }}
    >
      <h2>{id ? title : `New ${noun}`}</h2>
      {message && <Alert tone="error">{message}</Alert>}
      {children(problems)}
      <div className={look.end}>
        {id && (
          <button
            type="button"
            className={cx('btn btn-ghost', look.away)}
            disabled={pending}
            onClick={() => setAsking(true)}
          >
            {words.label}
          </button>
        )}
        <button type="button" className="btn btn-secondary" onClick={cancel}>
          Cancel
        </button>
        <button type="submit" className="btn btn-primary" disabled={pending}>
          {pending ? 'Saving…' : `Save ${noun}`}
        </button>
      </div>
      {id && (
        <ConfirmDialog
          open={asking}
          onClose={() => setAsking(false)}
          title={words.title}
          description={removing}
          confirmLabel={pending ? words.pending : words.confirm}
          pending={pending}
          onConfirm={remove}
        />
      )}
    </form>
  );
}
