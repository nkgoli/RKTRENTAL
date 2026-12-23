'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { ledgerDate, monthRangeLabel } from '@/components/payments/ledger-view';
import { Alert, Button, ConfirmDialog, Field, Select, useToast } from '@/components/ui';
import type { RentStart } from '@/lib/leases/monthly';
import { formatMoney } from '@/lib/ledger/statement';
import { chargeFromAction } from '../actions';

/** The months a lease went on without being charged for them. */
export function UnchargedRent({
  starts,
  ...lease
}: {
  leaseId: string;
  placeLabel: string;
  starts: RentStart[];
}) {
  return (
    <div className="row" style={{ flexWrap: 'wrap', gap: '6px 12px', marginBottom: 12 }}>
      <span>
        <strong>{monthRangeLabel(starts[0].month, starts[starts.length - 1].month)}</strong> not
        charged
      </span>
      <RentStartButton {...lease} starts={starts} goesOn />
    </div>
  );
}

/** Keeps a lease that has ended from month to month, or adds the rent nobody was charged for. */
export function RentStartButton({
  leaseId,
  placeLabel,
  starts,
  goesOn,
}: {
  leaseId: string;
  placeLabel: string;
  /** The months to choose from, the earliest first. */
  starts: RentStart[];
  /** It goes from month to month already. */
  goesOn: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  // What is there to charge now, or for a lease that was charged late, all of it.
  const usual = goesOn ? starts[0] : (starts.filter(({ adds }) => adds).at(-1) ?? starts[0]);
  const [month, setMonth] = useState<string | null>(null);
  const [problem, setProblem] = useState('');
  const [pending, start] = useTransition();
  const chosen = starts.find((option) => option.month === month) ?? usual;
  const label = goesOn ? 'Add rent' : 'Keep month to month';

  const close = () => {
    if (pending) return;
    setProblem('');
    setMonth(null);
    setOpen(false);
  };
  const confirm = () =>
    start(async () => {
      setProblem('');
      try {
        const { message } = await chargeFromAction(leaseId, chosen.month);
        if (message) return setProblem(message);
      } catch {
        return setProblem('This could not be saved. Try again.');
      }
      setOpen(false);
      toast.success(goesOn ? 'Rent added' : 'Kept month to month');
      router.refresh();
    });

  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>
        {label}
      </Button>
      <ConfirmDialog
        open={open}
        onClose={close}
        title={goesOn ? 'Add missing rent?' : 'Keep this lease month to month?'}
        description={placeLabel}
        confirmLabel={pending ? 'Saving…' : label}
        tone="primary"
        pending={pending}
        onConfirm={confirm}
      >
        <div className="form">
          {problem && <Alert tone="error">{problem}</Alert>}
          {starts.length > 1 && (
            <Field label="Rent from">
              <Select value={chosen.month} onChange={(event) => setMonth(event.target.value)}>
                {starts.map((option) => (
                  <option key={option.month} value={option.month}>
                    {monthRangeLabel(option.month, option.month)}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <p aria-live="polite" style={{ margin: 0 }}>
            {chosen.adds
              ? `Adds ${formatMoney(chosen.adds.cents)} for ${monthRangeLabel(chosen.adds.from, chosen.adds.until)}`
              : `First rent due ${ledgerDate(chosen.due)}`}
          </p>
        </div>
      </ConfirmDialog>
    </>
  );
}
