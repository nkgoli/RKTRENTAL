'use client';

import { useState } from 'react';
import type { PaymentLease } from '@/lib/ledger';
import type { PayableLease } from '@/lib/ledger/received';
import type { PaymentView } from './ledger-view';
import { PaymentDialog } from './PaymentDialog';
import { RefundDialog } from './RefundDialog';

/** The form on a page whose address asks for it (`?record=`). */
export function RecordPayment(props: { leases: PayableLease[]; leaseId?: string }) {
  const [open, setOpen] = useState(true);
  return open && <PaymentDialog {...props} onClose={() => setOpen(false)} />;
}

/** The same for giving one back (`?refund=`). */
export function RefundPayment(props: { payment: PaymentView; lease: PaymentLease }) {
  const [open, setOpen] = useState(true);
  return open && <RefundDialog {...props} request="refund" onClose={() => setOpen(false)} />;
}
