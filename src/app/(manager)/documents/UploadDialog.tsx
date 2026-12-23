'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState, useTransition, type ReactNode } from 'react';
import { Dialog } from '@/components/ui';

export function UploadDialog({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [closed, setClosed] = useState(false);
  const [leaving, leave] = useTransition();
  useEffect(() => {
    const check = () => {
      if (window.location.hash === '#upload') setOpen(true);
    };
    check();
    window.addEventListener('hashchange', check);
    return () => window.removeEventListener('hashchange', check);
  }, []);
  // The router drops a refresh that is still on its way when the address changes, like the one
  // after an upload, and one that is asked for at that moment as well. So this waits for it.
  useEffect(() => {
    if (!closed || leaving) return;
    setClosed(false);
    router.refresh();
  }, [closed, leaving, router]);
  return (
    <Dialog
      open={open}
      onClose={() => {
        setOpen(false);
        if (window.location.hash !== '#upload') return;
        setClosed(true);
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
