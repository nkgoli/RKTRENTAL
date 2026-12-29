'use client';

import { useState } from 'react';
import {
  endChargeAction,
  saveChargeAction,
  saveExtraAction,
} from '@/app/(manager)/payments/actions';
import { EntryDialog } from '@/components/returns/EntryDialog';
import { typed } from '@/components/returns/fields';
import { Button, Field, FormRow, Input, Select } from '@/components/ui';
import type { ChargeKindName } from '@/lib/ledger/core';
import type { ChargeProblems, ExtraProblems } from '@/lib/ledger/payment-input';
import type { PayableLease } from '@/lib/ledger/received';
import { CHARGE_KINDS, formatMoney } from '@/lib/ledger/statement';
import { localToday } from '@/lib/local-day';
import type { Ending } from '../look/useEntry';
import { ExtraNotes, useExtra } from './extra-entry';
import { EXTRA_WAYS, ExtraFields, Ways } from './ExtraFields';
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

const WAYS = { once: 'Once', ...EXTRA_WAYS } as const;

/**
 * Adds a charge to a lease: a single one, one that comes with the rent of each month, or money off it.
 * Rendered only while it is open.
 */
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
  const [wanted, setWanted] = useState<keyof typeof WAYS>('once');
  // What was typed already goes along when it is to be charged in another way.
  const [words, setWords] = useState({ name: '', amount: '' });
  const only = leases.length === 1 ? leases[0] : undefined;
  const lease = only ?? leases.find(({ id }) => id === chosen);
  // Rent comes to an end with its lease, and what comes with it does, too.
  const goesOn = lease ? lease.active : leases.some(({ active }) => active);
  const way = goesOn ? wanted : 'once';
  const extra = useExtra(lease?.active ? lease.id : null);
  return (
    <EntryDialog<ChargeProblems & ExtraProblems>
      noun={way === 'discount' ? 'discount' : 'charge'}
      id={null}
      verb={extra.question ? 'Confirm' : undefined}
      onChange={extra.forget}
      onSave={(id, data) =>
        way === 'once'
          ? saveChargeAction(id, data)
          : extra.save((form) => saveExtraAction(id, form), data)
      }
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
          {goesOn && (
            <Ways
              ways={WAYS}
              chosen={way}
              choose={(next, form) => {
                setWords(typedWords(form));
                setWanted(next);
              }}
            />
          )}
          {way === 'once' ? (
            <>
              <OwnFields kind="OTHER" name={words.name} dueOn={today} problems={problems} />
              <Amount text={words.amount} problem={problems.amount} />
            </>
          ) : (
            <>
              <ExtraFields
                discount={way === 'discount'}
                words={words}
                choices={extra.choices}
                loading={extra.loading}
                failed={extra.failed}
                problems={problems}
              />
              <ExtraNotes {...extra} />
            </>
          )}
        </>
      )}
    </EntryDialog>
  );
}

/** What a charge is for and how much it is, in whichever way it is written down. */
function typedWords(form: HTMLFormElement | null) {
  const data = form ? new FormData(form) : undefined;
  const text = (name: string) => String(data?.get(name) ?? '');
  return { name: text('name') || text('description'), amount: text('amount') };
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
  text = typed(cents),
  before,
  problem,
}: {
  cents?: number;
  /** What somebody typed already. */
  text?: string;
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
        defaultValue={text}
        required
      />
    </Field>
  );
}
