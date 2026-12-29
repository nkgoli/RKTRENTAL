'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { ZONE_COOKIE } from '@/lib/reader-day';

const YEAR = 365 * 24 * 60 * 60;

/**
 * Tells the server in which time zone somebody reads, so that "Today" is their day. The page that was
 * written before it knew is asked for again.
 */
export function ReaderZone() {
  const { refresh } = useRouter();
  useEffect(() => {
    const tell = () => {
      const { timeZone } = new Intl.DateTimeFormat().resolvedOptions();
      const cookie = `${ZONE_COOKIE}=${timeZone}`;
      if (!timeZone || document.cookie.split('; ').includes(cookie)) return;
      const secure = window.location.protocol === 'https:' ? '; Secure' : '';
      document.cookie = `${cookie}; Path=/; Max-Age=${YEAR}; SameSite=Lax${secure}`;
      refresh();
    };
    tell();
    // Whoever travels comes back to an open page somewhere else.
    document.addEventListener('visibilitychange', tell);
    return () => document.removeEventListener('visibilitychange', tell);
  }, [refresh]);
  return null;
}
