'use client';

import type { ReactNode } from 'react';
import { leads } from '@/lib/auth/areas';
import { useMember } from './member';

/** The way to a page, for those on the team it is open to. The others read `instead`, if anything. */
export function WayTo({
  page,
  instead = null,
  children,
}: {
  page: string;
  instead?: ReactNode;
  children: ReactNode;
}) {
  return <>{leads(useMember(), page) ? children : instead}</>;
}
