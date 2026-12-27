import type { ReactNode } from 'react';
import type { NextTerms } from '@/lib/leases/paper';
import { useToast } from '../ui/Toast';
import { lostText, sendFiles, type LeaseFile } from '../upload/LeaseFiles';
import type { Tenant } from './People';

/** What the forms for a lease that is uploaded have in common. */
export type Upload = {
  /** Which lease it is. */
  head: ReactNode;
  files: LeaseFile[];
  choose: (files: LeaseFile[]) => void;
  /** Everyone who lives here now. */
  known: Tenant[];
  /** What the lease before it says. */
  terms: NextTerms | null;
};

/** Puts the files with a lease that was just saved, and says how that went. */
export function useUploaded(done: () => void, title = 'Lease saved') {
  const toast = useToast();
  return async (leaseId: string, files: readonly LeaseFile[]) => {
    const view = { label: 'View', href: `/leases/${leaseId}` };
    const { lost } = await sendFiles(leaseId, files);
    toast.success(title, view);
    if (lost) toast.push({ tone: 'error', message: lostText(lost), action: view });
    done();
  };
}
