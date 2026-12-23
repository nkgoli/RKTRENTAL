'use client';

import { removeMortgageAction, saveMortgageAction } from '@/app/(manager)/returns/actions';
import { Field, FormRow, Input } from '@/components/ui';
import { formatMoney } from '@/lib/ledger/statement';
import { EntryDialog, PropertyField, type EntryProperty } from './EntryDialog';
import type { MortgageView } from './mortgage-view';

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
          <FormRow>
            <Field
              label="Monthly payment"
              hint="Principal and interest only"
              error={problems.monthlyPayment}
            >
              <Input
                name="monthlyPayment"
                inputMode="decimal"
                placeholder="1,850.00"
                autoComplete="off"
                defaultValue={mortgage ? formatMoney(mortgage.monthlyCents).slice(1) : ''}
                required
              />
            </Field>
            <Field label="Lender" optional error={problems.lender}>
              <Input
                name="lender"
                autoComplete="off"
                maxLength={80}
                defaultValue={mortgage?.lender ?? ''}
              />
            </Field>
          </FormRow>
          <FormRow>
            <Field label="First payment" error={problems.firstPaymentOn}>
              <Input
                name="firstPaymentOn"
                type="date"
                defaultValue={mortgage?.firstPaymentOn ?? ''}
                required
              />
            </Field>
            <Field label="Last payment" optional error={problems.lastPaymentOn}>
              <Input
                name="lastPaymentOn"
                type="date"
                defaultValue={mortgage?.lastPaymentOn ?? ''}
              />
            </Field>
          </FormRow>
        </>
      )}
    </EntryDialog>
  );
}
