'use client';

import { removeMortgageAction, saveMortgageAction } from '@/app/(manager)/returns/actions';
import type { MortgageView } from '@/lib/mortgages/view';
import type { EntryProperty } from '@/lib/properties/places';
import { EntryDialog, PropertyField } from './EntryDialog';
import { MortgageFields } from './fields';

/** Enters what is paid on a loan, or puts it right. */
export function MortgageDialog({
  mortgage,
  properties,
  onClose,
}: {
  mortgage?: MortgageView;
  properties: EntryProperty[];
  onClose: () => void;
}) {
  return (
    <EntryDialog
      noun="mortgage"
      id={mortgage?.id ?? null}
      request="mortgage"
      removing="Past months no longer count its payments either."
      onSave={saveMortgageAction}
      onRemove={removeMortgageAction}
      onClose={onClose}
    >
      {(problems) => (
        <>
          <PropertyField
            properties={
              mortgage ? [{ id: mortgage.propertyId, name: mortgage.propertyName }] : properties
            }
            error={problems.propertyId}
          />
          <MortgageFields mortgage={mortgage} problems={problems} />
        </>
      )}
    </EntryDialog>
  );
}
