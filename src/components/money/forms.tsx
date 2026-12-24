'use client';

import type { ReactNode } from 'react';
import {
  removeExpenseAction,
  removeMortgageAction,
  saveExpenseAction,
  saveMortgageAction,
} from '@/app/(manager)/returns/actions';
import type { ExpenseProblems } from '@/lib/expenses/core';
import type { ExpenseView } from '@/lib/expenses/view';
import { fullDay, monthEnd } from '@/lib/homes/look';
import { formatMoney } from '@/lib/ledger/statement';
import { localToday } from '@/lib/local-day';
import type { MortgageProblems } from '@/lib/mortgages/core';
import type { MortgageView } from '@/lib/mortgages/view';
import look from '../look/look.module.css';
import { PropertyField, type EntryProperty } from '../returns/EntryDialog';
import { ExpenseFields, MortgageFields } from '../returns/fields';
import { useEntry, type SaveEntry } from '../returns/useEntry';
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
  done: () => void;
  cancel: () => void;
};

/** A cost that is written down, put right or removed. */
export function CostForm({
  cost,
  month,
  properties,
  propertyId,
  elsewhere,
  done,
  cancel,
}: Common & {
  cost?: ExpenseView;
  /** The one that is shown: a new cost is most likely from it. */
  month: string;
}) {
  const today = localToday();
  return (
    <EntryForm<ExpenseProblems>
      noun="cost"
      id={cost?.id ?? null}
      removing={cost && `${formatMoney(cost.amountCents)} · ${fullDay(cost.day)}`}
      onSave={saveExpenseAction}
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
            problems={problems}
          />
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
  id,
  removing,
  onSave,
  onRemove,
  afterwards,
  done,
  cancel,
  children,
}: {
  noun: 'cost' | 'loan';
  /** Null for a new one. */
  id: string | null;
  /** Said before it is removed. */
  removing?: string;
  onSave: SaveEntry<Problems>;
  onRemove: (id: string) => Promise<void>;
  afterwards?: (data: FormData) => ToastInput['action'];
  done: () => void;
  cancel: () => void;
  children: (problems: Partial<Problems>) => ReactNode;
}) {
  const toast = useToast();
  const Noun = noun[0].toUpperCase() + noun.slice(1);
  const { form, problems, message, pending, asking, setAsking, save, remove } = useEntry({
    noun,
    id,
    onSave,
    onRemove,
    onSaved: (data) => {
      toast.success(`${Noun} ${id ? 'saved' : 'added'}`, afterwards?.(data));
      done();
    },
    onRemoved: () => {
      toast.success(`${Noun} removed`);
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
      <h2>{id ? Noun : `New ${noun}`}</h2>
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
            Remove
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
          title={`Remove this ${noun}?`}
          description={removing}
          confirmLabel={pending ? 'Removing…' : 'Remove'}
          pending={pending}
          onConfirm={remove}
        />
      )}
    </form>
  );
}
