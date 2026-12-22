'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ClauseHandle } from './ClauseEditor';

/** Finds, focuses and scrolls to the clauses on an editor's page, and knows which one is in view. */
export function useClauses() {
  const canvas = useRef<HTMLDivElement>(null);
  /** The clause being edited. */
  const [active, setActive] = useState<string | null>(null);
  const [inView, setInView] = useState<string | null>(null);
  const [handles] = useState(() => new Map<string, ClauseHandle>());
  const [refs] = useState(() => new Map<string, (handle: ClauseHandle | null) => void>());

  /** One stable ref for each clause, so typing in one does not render the others again. */
  const refFor = useCallback(
    (id: string) => {
      let ref = refs.get(id);
      if (!ref) {
        ref = (handle) => {
          if (handle) handles.set(id, handle);
          else handles.delete(id);
        };
        refs.set(id, ref);
      }
      return ref;
    },
    [handles, refs],
  );
  const handle = useCallback((id: string) => handles.get(id), [handles]);

  /** False when the clause is not on screen, or not yet. */
  const scrollTo = useCallback((id: string, block: ScrollLogicalPosition = 'start') => {
    const clause = canvas.current?.querySelector(`[data-clause="${CSS.escape(id)}"]`);
    clause?.scrollIntoView({ block, behavior: 'instant' });
    return Boolean(clause);
  }, []);

  /** Waits for the page to catch up with an edit; a run that returns false is tried again. */
  const waiting = useRef<(() => boolean | void) | null>(null);
  useEffect(() => {
    const run = waiting.current;
    if (run && run() !== false && waiting.current === run) waiting.current = null;
  });
  const afterEdit = useCallback((run: (() => boolean | void) | null) => {
    waiting.current = run;
  }, []);

  const focusClause = useCallback(
    (id: string, part: 'title' | 'start' | 'end') => {
      const go = () => {
        const clause = handles.get(id);
        if (!clause) return false;
        scrollTo(id, 'center');
        if (part === 'title') clause.focusTitle();
        else clause.wording()?.focus(part);
        return true;
      };
      if (!go()) waiting.current = go;
    },
    [handles, scrollTo],
  );

  // The outline follows along only while the page is scrolled by hand.
  const byHand = useRef(false);
  const holdOutline = useCallback(() => {
    byHand.current = false;
  }, []);
  const goTo = useCallback(
    (id: string) => {
      byHand.current = false;
      setInView(id);
      scrollTo(id);
    },
    [scrollTo],
  );
  const [scrolling] = useState(() => {
    const started = () => {
      byHand.current = true;
    };
    return {
      onWheel: started,
      onTouchMove: started,
      onScroll: () => {
        const root = canvas.current;
        if (!byHand.current || !root) return;
        const line = root.getBoundingClientRect().top + 140;
        let current: string | null = null;
        for (const element of root.querySelectorAll<HTMLElement>('[data-clause]')) {
          if (element.getBoundingClientRect().top > line) break;
          current = element.dataset.clause ?? null;
        }
        setInView(current);
      },
    };
  });

  return {
    canvas,
    /** For the element that scrolls. */
    scrolling,
    active,
    setActive,
    inView,
    setInView,
    refFor,
    handle,
    scrollTo,
    afterEdit,
    focusClause,
    goTo,
    holdOutline,
  };
}
