'use client';

import { useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { RowMenu } from '@/components/ui/RowMenu';
import type { PaymentLease } from '@/lib/ledger';
import type { PaymentView, RefundView } from './ledger-view';
import { PaymentDialog } from './PaymentDialog';
import { MoveDialog, NoteDialog, ReturnDialog } from './PaymentDialogs';
import { RefundDialog } from './RefundDialog';
import { SettlePayment } from './SettlePayment';

type Act = 'edit' | 'refund' | 'returned' | 'move' | 'answer' | 'note';

/** All that a manager can do about a payment by hand. */
export function PaymentMenu({ payment, lease }: { payment: PaymentView; lease: PaymentLease }) {
  const [open, setOpen] = useState<Act | null>(null);
  const close = () => setOpen(null);
  const { acts, entry, returned, note } = payment;
  const here = payment.status === 'SUCCEEDED';
  const words: Record<Act, string> = {
    edit: returned ? 'Edit payment' : 'Edit',
    refund: 'Refund',
    returned: returned ? 'Edit return' : 'Mark as returned',
    move: 'Change lease',
    answer: here ? 'Mark as not received' : 'Mark as received',
    note: note ? 'Edit note' : 'Add note',
  };
  const possible = (Object.keys(words) as Act[]).filter((act) => acts[act]);
  if (!possible.length) return null;
  const dialogs: Record<Act, () => ReactNode> = {
    edit: () => entry && <PaymentDialog entry={entry} onClose={close} />,
    refund: () => <RefundDialog payment={payment} lease={lease} onClose={close} />,
    returned: () => <ReturnDialog payment={payment} lease={lease} onClose={close} />,
    move: () => <MoveDialog payment={payment} onClose={close} />,
    answer: () => <SettlePayment payment={payment} answered={here} onClose={close} />,
    note: () => <NoteDialog payment={payment} onClose={close} />,
  };
  return (
    <>
      <RowMenu label={`More about ${payment.reference}, ${payment.dateLabel}`} closes>
        {possible.map((act) => (
          <button key={act} type="button" onClick={() => setOpen(act)}>
            {words[act]}
          </button>
        ))}
      </RowMenu>
      {open && createPortal(dialogs[open](), document.body)}
    </>
  );
}

/** Puts right what went back of it, where a manager wrote that down. */
export function RefundEdit({
  payment,
  refund,
  lease,
  className,
}: {
  payment: PaymentView;
  refund: RefundView;
  lease: PaymentLease;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  if (!refund.entry) return null;
  const when = refund.dateLabel ?? payment.dateLabel;
  return (
    <>
      <button
        type="button"
        className={className}
        aria-label={`Edit refund, ${when}`}
        onClick={() => setOpen(true)}
      >
        Edit
      </button>
      {open && (
        <RefundDialog
          payment={payment}
          refund={refund}
          lease={lease}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

/** The bank never said how it ended: that is asked first of all. */
export function SettleButton({ payment, className }: { payment: PaymentView; className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className={className}
        aria-label={`Settle ${payment.reference}, ${payment.dateLabel}`}
        onClick={() => setOpen(true)}
      >
        Settle
      </button>
      {open &&
        createPortal(
          <SettlePayment payment={payment} onClose={() => setOpen(false)} />,
          document.body,
        )}
    </>
  );
}
