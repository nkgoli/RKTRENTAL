'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, useTransition, type ReactNode } from 'react';
import { useAsked } from '@/components/shell/section';
import { Dialog } from '@/components/ui';

export function UploadDialog({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const closed = useRef(false);
  const [leaving, leave] = useTransition();
  useAsked(
    '#upload',
    useCallback(() => setOpen(true), []),
  );
  // The router drops a refresh that is still on its way when the address changes, like the one
  // after an upload, and one that is asked for at that moment as well. So this waits for it.
  useEffect(() => {
    if (!closed.current || leaving) return;
    closed.current = false;
    router.refresh();
  }, [leaving, router]);
  return (
    <Dialog
      open={open}
      onClose={() => {
        setOpen(false);
        if (window.location.hash !== '#upload') return;
        closed.current = true;
        leave(() =>
          router.replace(window.location.pathname + window.location.search, { scroll: false }),
        );
      }}
      title="Upload files"
      size="lg"
    >
      {children}
    </Dialog>
  );
}
