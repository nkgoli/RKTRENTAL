'use client';

import { useState } from 'react';
import type { PayableLease } from '@/lib/ledger/received';
import { PaymentDialog } from './PaymentDialog';

/** The form on a page whose address asks for it (`?record=`). */
export function RecordPayment(props: { leases: PayableLease[]; leaseId?: string }) {
  const [open, setOpen] = useState(true);
  return open && <PaymentDialog {...props} onClose={() => setOpen(false)} />;
}
