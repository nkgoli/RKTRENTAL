'use client';

import { useSyncExternalStore } from 'react';
import { Field, Input } from '@/components/ui';
import type { LeavingDates } from '@/lib/leases/close';
import { localToday } from '@/lib/local-day';

const never = () => () => {};

/** The day somebody left, in a dialog that ends their lease. */
export function LeavingDate({
  label,
  dates: { value, min, max },
  error,
}: {
  label: string;
  dates: LeavingDates;
  error?: string;
}) {
  // Whoever fills it in may still have yesterday.
  const today = useSyncExternalStore(
    never,
    () => localToday(),
    () => max,
  );
  const last = today >= min && today < max ? today : max;
  return (
    <Field label={label} error={error}>
      <Input
        key={last}
        name="left"
        type="date"
        min={min}
        max={last}
        defaultValue={value < last ? value : last}
        required
      />
    </Field>
  );
}
