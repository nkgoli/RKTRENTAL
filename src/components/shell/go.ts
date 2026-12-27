'use client';

import { useEffect, type MouseEvent } from 'react';

/** Loads a page in full. It shows what was just saved then, and nothing is left of this one. */
export const load = (href: string) => window.location.assign(href);

/** Told to the page before a link is followed. A page that opens it where it is cancels it. */
const GO = 'rr:go';

/** For a link that a page can open in place. Says whether the browser goes on to its address. */
export function follow(event: MouseEvent, href: string): boolean {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return true;
  const ask = new CustomEvent(GO, { detail: href, cancelable: true });
  if (window.dispatchEvent(ask)) return true;
  event.preventDefault();
  return false;
}

/** Opens addresses of the given page in place. `open` has to keep its identity. */
export function useGo(pathname: string, open: (query: URLSearchParams) => boolean) {
  useEffect(() => {
    const go = (event: Event) => {
      const url = new URL((event as CustomEvent<string>).detail, window.location.href);
      if (url.pathname === pathname && open(url.searchParams)) event.preventDefault();
    };
    window.addEventListener(GO, go);
    return () => window.removeEventListener(GO, go);
  }, [pathname, open]);
}
