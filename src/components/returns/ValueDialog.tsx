'use client';

import { removeValueAction, saveValueAction } from '@/app/(manager)/returns/actions';
import { fullDay } from '@/lib/homes/look';
import { formatMoney } from '@/lib/ledger/statement';
import type { EntryProperty } from '@/lib/properties/places';
import type { ValueProblems } from '@/lib/worth/core';
import type { ValueRow } from '@/lib/worth/service';
import { EntryDialog, PropertyField } from './EntryDialog';
import { ValueFields } from './fields';

/** Enters what a property is worth, or puts it right. */
export function ValueDialog({
  value,
  properties,
  onClose,
}: {
  value?: ValueRow;
  /** What it can be for: only its own for one that is there. */
  properties: EntryProperty[];
  onClose: () => void;
}) {
  return (
    <EntryDialog<ValueProblems>
      noun="value"
      id={value?.id ?? null}
      request="value"
      removing={value && `${formatMoney(value.cents)} · ${fullDay(value.on)}`}
      onSave={saveValueAction}
      onRemove={removeValueAction}
      onClose={onClose}
    >
      {(problems) => (
        <>
          <PropertyField properties={properties} error={problems.propertyId} />
          <ValueFields value={value} problems={problems} />
        </>
      )}
    </EntryDialog>
  );
}
