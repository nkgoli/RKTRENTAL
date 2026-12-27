'use client';

import { useEffect, type RefObject } from 'react';
import { useLoaded } from '@/components/ui/early';

/** Puts what is beside an element, and beside everything it is in, out of reach. Messages stay. */
export function cover(root: Element): () => void {
  const behind: Element[] = [];
  for (let own: Element | null = root; own && own !== document.body; own = own.parentElement)
    for (const other of own.parentElement?.children ?? [])
      if (
        other !== own &&
        !other.hasAttribute('inert') &&
        !other.matches('script, style, [data-toasts]')
      ) {
        other.setAttribute('inert', '');
        behind.push(other);
      }
  return () => {
    for (const element of behind) element.removeAttribute('inert');
  };
}

/** The page covers the app: nothing behind it can be reached or scrolled. True once it is ready. */
export function useCover(root: RefObject<HTMLElement | null>): boolean {
  useEffect(() => {
    const uncover = cover(root.current!);
    const { overflow } = document.body.style;
    document.body.style.overflow = 'hidden';
    return () => {
      uncover();
      document.body.style.overflow = overflow;
    };
  }, [root]);
  return useLoaded();
}
