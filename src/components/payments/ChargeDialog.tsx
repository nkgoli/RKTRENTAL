'use client';

import { useState } from 'react';
import { endChargeAction, saveChargeAction } from '@/app/(manager)/payments/actions';
import { EntryDialog } from '@/components/returns/EntryDialog';
import { typed } from '@/components/returns/fields';
import { Button, Field, FormRow, Input, Select } from '@/components/ui';
import type { ChargeKindName } from '@/lib/ledger/core';
import type { ChargeProblems } from '@/lib/ledger/payment-input';
import type { PayableLease } from '@/lib/ledger/received';
import { CHARGE_KINDS, formatMoney } from '@/lib/ledger/statement';
import { localToday } from '@/lib/local-day';
import type { Ending } from '../look/useEntry';
import type { ChargeEntry, LedgerRowView } from './ledger-view';
import { LeaseSelect, newKey } from './PaymentFields';
import styles from './payment-dialog.module.css';

export type ChargeLease = Pick<PayableLease, 'id' | 'label' | 'active'>;

/** What the lease charges stays on the ledger, so that it isn't charged again. */
const WAIVE: Ending = {
  label: 'Waive',
  title: 'Waive this charge?',
  confirm: 'Waive',
  pending: 'Saving…',
  done: 'Charge waived',
  failed: 'The charge could not be waived. Try again.',
};

/** Adds a charge to a lease. Rendered only while it is open. */
export function AddChargeDialog({
  leases,
  leaseId = '',
  onClose,
}: {
  /** With a single one there is nothing to choose. */
  leases: ChargeLease[];
  leaseId?: string;
  onClose: () => void;
}) {
  const [key] = useState(newKey);
  const [today] = useState(() => localToday());
  const [chosen, setChosen] = useState(leaseId);
  const only = leases.length === 1 ? leases[0] : undefined;
  return (
    <EntryDialog<ChargeProblems>
      noun="charge"
      id={null}
      onSave={saveChargeAction}
      onClose={onClose}
    >
      {(problems) => (
        <>
          <input type="hidden" name="key" value={key} />
          {only ? (
            <p className={styles.lease} data-testid="dialog-lease">
              {only.label}
              <input type="hidden" name="leaseId" value={only.id} />
            </p>
          ) : (
            <LeaseSelect
              leases={leases}
              chosen={chosen}
              choose={setChosen}
              problem={problems.leaseId}
            />
          )}
          <OwnFields kind="OTHER" dueOn={today} problems={problems} />
          <Amount problem={problems.amount} />
        </>
      )}
    </EntryDialog>
  );
}

/** The button for it, with the leases that it can be added to. */
export function AddCharge({ leases, leaseId }: { leases: ChargeLease[]; leaseId?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" disabled={leases.length === 0} onClick={() => setOpen(true)}>
        Add charge
      </Button>
      {open && <AddChargeDialog leases={leases} leaseId={leaseId} onClose={() => setOpen(false)} />}
    </>
  );
}

/** Puts a charge right, lowers it, gives more time or lets it go. Rendered only while it is open. */
export function ChargeDialog({
  charge: { description, dateLabel, amountCents, originalCents, edit },
  onClose,
}: {
  charge: LedgerRowView & { edit: ChargeEntry };
  onClose: () => void;
}) {
  const [reason, setReason] = useState('');
  const { id, was, byHand, kind, name, dueOn, payBy } = edit;
  const before = originalCents === undefined ? undefined : `Was ${formatMoney(originalCents)}`;
  const end = byHand || amountCents > 0 ? () => endChargeAction(id, { was, reason }) : undefined;
  return (
    <EntryDialog<ChargeProblems>
      noun="charge"
      id={id}
      removing={`${description} · ${formatMoney(amountCents)}`}
      ending={byHand ? undefined : WAIVE}
      onSave={saveChargeAction}
      onRemove={end}
      onClose={onClose}
    >
      {(problems) => (
        <>
          <input type="hidden" name="was" value={was} />
          {byHand ? (
            <>
              <OwnFields kind={kind} name={name} dueOn={dueOn} problems={problems} />
              <Amount cents={amountCents} before={before} problem={problems.amount} />
            </>
          ) : (
            <>
              <p className={styles.lease}>
                {description} · Due {dateLabel}
              </p>
              <FormRow>
                <Amount cents={amountCents} before={before} problem={problems.amount} />
                <Field label="Pay by" optional error={problems.payBy}>
                  <Input name="payBy" type="date" min={dueOn} defaultValue={payBy ?? ''} />
                </Field>
              </FormRow>
            </>
          )}
          <Field label="Reason" optional error={problems.reason}>
            <Input
              name="reason"
              autoComplete="off"
              maxLength={500}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </Field>
        </>
      )}
    </EntryDialog>
  );
}

/** What a manager says about a charge of their own. */
function OwnFields({
  kind: given,
  name,
  dueOn,
  problems,
}: {
  kind: ChargeKindName;
  name?: string | null;
  dueOn: string;
  problems: ChargeProblems;
}) {
  const [kind, setKind] = useState(given);
  return (
    <>
      <FormRow>
        <Field label="Type" error={problems.kind}>
          <Select
            name="kind"
            value={kind}
            onChange={(event) => setKind(event.target.value as ChargeKindName)}
          >
            {Object.entries(CHARGE_KINDS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Due" error={problems.date}>
          <Input name="date" type="date" defaultValue={dueOn} required />
        </Field>
      </FormRow>
      {/* A fee can be for anything. The others say what they are. */}
      <Field label="Description" optional={kind !== 'OTHER'} error={problems.description}>
        <Input
          name="description"
          autoComplete="off"
          maxLength={200}
          placeholder={kind === 'OTHER' ? 'Pet fee' : CHARGE_KINDS[kind]}
          defaultValue={name ?? ''}
          required={kind === 'OTHER'}
        />
      </Field>
    </>
  );
}

function Amount({
  cents,
  before,
  problem,
}: {
  cents?: number;
  /** What it was before somebody changed it. */
  before?: string;
  problem?: string;
}) {
  return (
    <Field label="Amount" hint={before} error={problem}>
      <Input
        name="amount"
        inputMode="decimal"
        autoComplete="off"
        placeholder="150.00"
        defaultValue={typed(cents)}
        required
      />
    </Field>
  );
}
