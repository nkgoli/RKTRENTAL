'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { dayRangeLabel, ledgerDate, monthRangeLabel } from '@/components/payments/ledger-view';
import { Alert, Button, ConfirmDialog, Field, Select, useToast } from '@/components/ui';
import type { RentStart } from '@/lib/leases/monthly';
import { formatMoney } from '@/lib/ledger/statement';
import { chargeFromAction } from '../actions';

const dayOf = (date: Date) => date.toISOString().slice(0, 10);
/** "October 2026", or the days of a month that was charged in part before. */
const startLabel = ({ due, until, month }: RentStart) =>
  until ? dayRangeLabel(due, until) : monthRangeLabel(month, month);
/** The same for all of it, up to the rent that is due last. */
const spanLabel = (first: RentStart, last: Date) =>
  dayOf(first.due) === dayOf(last)
    ? startLabel(first)
    : monthRangeLabel(first.month, dayOf(last).slice(0, 7));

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
        <strong>{spanLabel(starts[0], starts[starts.length - 1].due)}</strong> not charged
      </span>
      <RentStartButton {...lease} starts={starts} kind="missing" />
    </div>
  );
}

const WORDS = {
  /** A lease that stopped with its end date. */
  keep: {
    button: 'Keep month to month',
    title: 'Keep this lease month to month?',
    confirm: 'Keep month to month',
    done: 'Kept month to month',
  },
  /** One that went on, and nobody was charged. */
  missing: {
    button: 'Add rent',
    title: 'Add missing rent?',
    confirm: 'Add rent',
    done: 'Rent added',
  },
  /** Months from before the ledger begins. */
  earlier: {
    button: 'Add earlier rent',
    title: 'Add earlier rent?',
    confirm: 'Add rent',
    done: 'Rent added',
  },
};

/** Keeps a lease that has ended from month to month, or adds the rent nobody was charged for. */
export function RentStartButton({
  leaseId,
  placeLabel,
  starts,
  kind,
}: {
  leaseId: string;
  placeLabel: string;
  /** What to choose from, the earliest first. */
  starts: RentStart[];
  kind: keyof typeof WORDS;
}) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  // What is there to charge now, or for a lease that was charged late, all of it.
  const usual =
    kind === 'keep' ? (starts.filter(({ adds }) => adds).at(-1) ?? starts[0]) : starts[0];
  const [day, setDay] = useState<string | null>(null);
  const [problem, setProblem] = useState('');
  const [pending, start] = useTransition();
  const chosen = starts.find(({ due }) => dayOf(due) === day) ?? usual;
  const words = WORDS[kind];

  const close = () => {
    if (pending) return;
    setProblem('');
    setDay(null);
    setOpen(false);
  };
  const confirm = () =>
    start(async () => {
      setProblem('');
      try {
        const { message } = await chargeFromAction(leaseId, dayOf(chosen.due));
        if (message) return setProblem(message);
      } catch {
        return setProblem('This could not be saved. Try again.');
      }
      setOpen(false);
      toast.success(words.done);
      router.refresh();
    });

  return (
    <>
      <Button
        size="sm"
        variant={kind === 'earlier' ? 'ghost' : 'secondary'}
        onClick={() => setOpen(true)}
      >
        {words.button}
      </Button>
      <ConfirmDialog
        open={open}
        onClose={close}
        title={words.title}
        description={placeLabel}
        confirmLabel={pending ? 'Saving…' : words.confirm}
        tone="primary"
        pending={pending}
        onConfirm={confirm}
      >
        <div className="form">
          {problem && <Alert tone="error">{problem}</Alert>}
          {starts.length > 1 && (
            <Field label="Rent from">
              <Select value={dayOf(chosen.due)} onChange={(event) => setDay(event.target.value)}>
                {starts.map((option) => (
                  <option key={dayOf(option.due)} value={dayOf(option.due)}>
                    {startLabel(option)}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <p aria-live="polite" style={{ margin: 0 }}>
            {chosen.adds
              ? `Adds ${formatMoney(chosen.adds.cents)} for ${spanLabel(chosen, chosen.adds.last)}`
              : `First rent due ${ledgerDate(chosen.due)}`}
          </p>
        </div>
      </ConfirmDialog>
    </>
  );
}
