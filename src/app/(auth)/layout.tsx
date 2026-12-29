import type { ReactNode } from 'react';
import { ReaderZone } from '@/components/shell/ReaderZone';

/** Whoever signs in here finds the first page after that in their own time zone. */
export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <ReaderZone />
      {children}
    </>
  );
}
