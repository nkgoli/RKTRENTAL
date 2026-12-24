'use client';

import { useCallback, useState } from 'react';
import { useAsked } from '@/components/shell/section';
import { Button } from '@/components/ui';
import { AddUnitForm } from './UnitForm';

export function AddUnitDialog({ propertyId }: { propertyId: string }) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  useAsked(
    '#add-unit',
    useCallback(() => setOpen(true), []),
  );
  return (
    <>
      <Button size="sm" icon="plus" onClick={() => setOpen(true)}>
        Add unit
      </Button>
      {open && <AddUnitForm propertyId={propertyId} onClose={close} />}
    </>
  );
}
