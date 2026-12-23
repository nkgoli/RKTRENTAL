'use client';

import { useEffect } from 'react';

/**
 * Brings a part of the page into view when the address names it. A page arrives in parts, and the
 * browser looks for it only once.
 */
export function useAnchor(id: string) {
  useEffect(() => {
    if (window.location.hash === `#${id}`) document.getElementById(id)?.scrollIntoView?.();
  }, [id]);
}
