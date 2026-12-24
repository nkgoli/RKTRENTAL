import { useEffect } from 'react';

/**
 * An address can name a part of a page (`/returns#expenses`). Pages arrive in parts, and the browser
 * and the router both look for that part only once: here it is brought into view when it comes later,
 * unless somebody has started to do something else by then.
 */
export function useSection(pathname: string) {
  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (!id) return;
    const show = () => {
      const section = document.getElementById(id);
      // What the server sends later waits in a hidden element until it takes its place.
      if (!section || section.closest('[hidden]')) return false;
      section.scrollIntoView?.();
      return true;
    };
    if (show()) return;
    const over = new AbortController();
    const arrivals = new MutationObserver(() => {
      if (show()) over.abort();
    });
    arrivals.observe(document.body, { childList: true, subtree: true });
    over.signal.addEventListener('abort', () => arrivals.disconnect());
    for (const type of ['wheel', 'touchmove', 'pointerdown', 'keydown'])
      window.addEventListener(type, () => over.abort(), { signal: over.signal, passive: true });
    return () => over.abort();
  }, [pathname]);
}

/**
 * Opens something when the address asks for it (`#upload`): the one the page came with, or a link on
 * it. The event itself says where the link went, because by the time it arrives the router may have
 * put its own address back.
 */
export function useAsked(hash: string, open: () => void) {
  useEffect(() => {
    if (window.location.hash === hash) open();
    const follow = ({ newURL }: HashChangeEvent) => {
      if (new URL(newURL).hash === hash) open();
    };
    window.addEventListener('hashchange', follow);
    return () => window.removeEventListener('hashchange', follow);
  }, [hash, open]);
}
