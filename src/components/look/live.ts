'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

/** Whoever comes back to a page after this long finds it loaded again. */
const OLD_MS = 5 * 60_000;

/**
 * What a page shows, and a way to load it again after something was saved. It is not the router that
 * loads it: a refresh is lost when the address changes before it has arrived.
 */
export function useLive<Data>(given: Data, load: () => Promise<Data>) {
  const [data, setData] = useState(given);
  const [before, setBefore] = useState(given);
  const loaded = useRef(0);
  // The server sent the page anew.
  if (before !== given) {
    setBefore(given);
    setData(given);
  }
  const reload = useCallback(async () => {
    try {
      setData(await load());
      loaded.current = Date.now();
    } catch {
      window.location.reload();
    }
  }, [load]);
  useEffect(() => {
    loaded.current = Date.now();
    const again = () => {
      loaded.current = Date.now();
      // Without a connection it stays as it was.
      load().then(setData, () => {});
    };
    const seen = () => {
      if (!document.hidden && Date.now() - loaded.current >= OLD_MS) again();
    };
    // The browser's Back can bring the page as it was before something changed elsewhere.
    const shown = ({ persisted }: PageTransitionEvent) => {
      if (persisted) again();
    };
    document.addEventListener('visibilitychange', seen);
    window.addEventListener('pageshow', shown);
    return () => {
      document.removeEventListener('visibilitychange', seen);
      window.removeEventListener('pageshow', shown);
    };
  }, [given, load]);
  return [data, reload] as const;
}
