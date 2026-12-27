import { useSyncExternalStore } from 'react';
import { localToday } from '@/lib/local-day';

const never = () => () => {};

/** The day where somebody looks from. The server doesn't know it, and says its own. */
export const useToday = (server: string): string =>
  useSyncExternalStore(
    never,
    () => localToday(),
    () => server,
  );
