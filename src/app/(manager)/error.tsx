'use client';

import { usePathname } from 'next/navigation';
import { RouteError } from '@/components/RouteError';
import { PLACES } from '@/components/shell/nav';

export default function ErrorBoundary(props: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const pathname = usePathname();
  return (
    <RouteError
      {...props}
      // The frame heads every page but the places.
      headingLevel={PLACES.some(({ href }) => href === pathname) ? 1 : 2}
      homeHref={pathname === '/dashboard' ? undefined : '/dashboard'}
      homeLabel="Back to Today"
    />
  );
}
