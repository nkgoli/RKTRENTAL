'use client';

import { WHAT_LENGTH, type Deduction, type DeductionProblems } from '@/lib/deposits/core';
import type { DepositView } from '@/lib/deposits/load';
import { formatMoney } from '@/lib/ledger/statement';
import { EntryDialog } from '../returns/EntryDialog';
import { typed } from '../returns/fields';
import { Receipts, useReceipts } from '../returns/Receipts';
import { Field, FormRow, Input, Select } from '../ui';
import { removeDeductionAction, saveDeductionAction } from './actions';

/** Something that comes off a deposit, with what proves it. Rendered only while it is open. */
export function DeductionDialog({
  leaseId,
  deduction,
  about,
  rooms,
  reload,
  onClose,
}: {
  leaseId: string;
  /** Missing for a new one. */
  deduction?: Deduction;
  about?: DepositView['about'][string];
  /** Of their move-out report. */
  rooms: DepositView['rooms'];
  reload: () => Promise<void>;
  onClose: () => void;
}) {
  const { save, ...receipts } = useReceipts<DeductionProblems>({
    of: 'deduction',
    noun: 'deduction',
    given: about?.files,
    onSave: (id, data) => saveDeductionAction(leaseId, id, data),
    partly: reload,
  });
  return (
    <EntryDialog<DeductionProblems>
      noun="deduction"
      id={deduction?.id ?? null}
      request="deduction"
      removing={deduction && `${deduction.what} · ${formatMoney(deduction.cents)}`}
      onSave={save}
      onRemove={removeDeductionAction}
      onClose={onClose}
    >
      {(problems) => (
        <>
          <Field label="What for" error={problems.what}>
            <Input
              name="what"
              autoComplete="off"
              maxLength={WHAT_LENGTH}
              placeholder="Broken window"
              defaultValue={deduction?.what}
              required
            />
          </Field>
          <FormRow>
            <Field label="Amount" error={problems.amount}>
              <Input
                name="amount"
                inputMode="decimal"
                autoComplete="off"
                placeholder="180.00"
                defaultValue={typed(deduction?.cents)}
                required
              />
            </Field>
            {rooms.length > 0 && (
              <Field label="Room" optional error={problems.room}>
                <Select name="room" defaultValue={about?.roomId ?? ''}>
                  <option value="">None</option>
                  {rooms.map(({ id, name }) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
          </FormRow>
          <Receipts {...receipts} />
        </>
      )}
    </EntryDialog>
  );
}
