'use client';

import { useState } from 'react';
import { removePayoutAction, savePayoutAction } from '@/app/(manager)/payments/actions';
import { EntryDialog, PropertyField } from '@/components/returns/EntryDialog';
import { typed } from '@/components/returns/fields';
import { Field, FormRow, Input, Select } from '@/components/ui';
import { monthName } from '@/lib/homes/look';
import { addMonths, type Cents } from '@/lib/ledger/core';
import { parseAmount, type PayoutProblems } from '@/lib/ledger/payment-input';
import type { SentPayout } from '@/lib/ledger/payouts';
import { formatMoney } from '@/lib/ledger/statement';
import { localToday } from '@/lib/local-day';
import { Handover, useHandover } from './PaidWith';
import { newKey } from './PaymentFields';

/** What a property still has for its owner in the month that is shown. */
export type PayoutProperty = {
  id: string;
  name: string;
  ownerName: string | null;
  /** Below nothing when more was sent than came in. */
  leftCents: Cents;
};

/** Writes down what an owner was sent, or puts it right. Rendered only while it is open. */
export function PayoutDialog({
  payout,
  propertyId = '',
  properties,
  month,
  thisMonth,
  elsewhere,
  onClose,
}: {
  payout?: SentPayout;
  /** The one a new payout is for, as far as that is known. */
  propertyId?: string;
  properties: PayoutProperty[];
  /** YYYY-MM: the one that is shown, and the one that runs now. */
  month: string;
  thisMonth: string;
  /** A way to a month that isn't shown. */
  elsewhere: (month: string) => { label: string; href: string };
  onClose: () => void;
}) {
  const [key] = useState(newKey);
  const [today] = useState(() => localToday());
  const [chosen, setChosen] = useState(
    payout?.propertyId ?? (properties.length === 1 ? properties[0].id : propertyId),
  );
  // Nothing has come in yet for a month that is still to come.
  const [of, setOf] = useState(payout?.month ?? (month > thisMonth ? thisMonth : month));
  const [kept, setKept] = useState(typed(payout?.keptCents || null));
  /** Null until somebody types one: then it is all that is there, less what they keep. */
  const [amount, setAmount] = useState(payout ? typed(payout.amountCents) : null);
  const by = useHandover(payout);

  // Only known for the month that is shown. What this payout took of it is there to be sent again.
  const property = of === month ? properties.find(({ id }) => id === chosen) : undefined;
  const its = payout?.propertyId === chosen && payout.month === month;
  const left = (property?.leftCents ?? 0) + (its ? payout.amountCents + payout.keptCents : 0);
  const keptCents = parseAmount(kept) ?? 0;
  const shown = amount ?? (property && left > 0 ? typed(Math.max(0, left - keptCents)) : '');
  const sentCents = parseAmount(shown);
  const rest = property && sentCents !== null ? left - sentCents - keptCents : 0;
  return (
    <EntryDialog<PayoutProblems>
      noun="payout"
      adding={{ verb: 'Record', done: 'recorded' }}
      id={payout?.id ?? null}
      removing="It shows as ready to send again."
      onSave={savePayoutAction}
      onRemove={removePayoutAction}
      afterwards={(data) => {
        const saved = String(data.get('month'));
        return saved === month ? undefined : elsewhere(saved);
      }}
      onClose={onClose}
    >
      {(problems) => (
        <>
          <input type="hidden" name="key" value={key} />
          <PropertyField
            properties={choices(properties, payout)}
            chosen={chosen}
            onChoose={setChosen}
            error={problems.propertyId}
          />
          <FormRow>
            <Field label="Month" error={problems.month}>
              <Select name="month" value={of} onChange={(event) => setOf(event.target.value)}>
                {months(thisMonth, of).map((one) => (
                  <option key={one} value={one}>
                    {monthName(one)} {one.slice(0, 4)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Sent" error={problems.date}>
              <Input
                name="date"
                type="date"
                max={today}
                defaultValue={
                  payout ? (payout.sentOn ?? localToday(new Date(payout.recordedAt))) : today
                }
                required
              />
            </Field>
          </FormRow>
          <FormRow>
            <Field label="Amount" hint={remains(rest)} error={problems.amount}>
              <Input
                name="amount"
                inputMode="decimal"
                placeholder="1,850.00"
                autoComplete="off"
                value={shown}
                onChange={(event) => setAmount(event.target.value)}
                required
              />
            </Field>
            <Field label="Kept for fees and costs" optional error={problems.kept}>
              <Input
                name="kept"
                inputMode="decimal"
                autoComplete="off"
                value={kept}
                onChange={(event) => setKept(event.target.value)}
              />
            </Field>
          </FormRow>
          <Handover label="Paid by" by={by} note={payout?.note} problems={problems} />
        </>
      )}
    </EntryDialog>
  );
}

/** Whatever a payout is for stays a choice, also once that property is archived. */
function choices(properties: PayoutProperty[], payout?: SentPayout) {
  const all = properties.map(({ id, name, ownerName }) => ({
    id,
    name: ownerName ? `${name} · ${ownerName}` : name,
  }));
  if (!payout || all.some(({ id }) => id === payout.propertyId)) return all;
  return [...all, { id: payout.propertyId, name: payout.propertyName }];
}

/** This one and the twelve before it, and the one that is chosen. The latest comes first. */
const months = (thisMonth: string, chosen: string) =>
  [
    ...new Set([
      ...Array.from({ length: 13 }, (_, before) => addMonths(thisMonth, -before)),
      chosen,
    ]),
  ]
    .sort()
    .reverse();

/** Said only when it isn't simply all that came in. */
function remains(cents: Cents): string | undefined {
  if (cents > 0) return `Leaves ${formatMoney(cents)} to send`;
  return cents < 0 ? `${formatMoney(-cents)} more than came in` : undefined;
}
