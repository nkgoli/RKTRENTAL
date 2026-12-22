'use client';

import { useCallback, useRef, useState } from 'react';

const LIMIT = 200;
/** Typing without a longer pause than this is one step to undo. */
const PAUSE = 1000;

/** A value with undo and redo. Changes with the same `key` in quick succession become one step. */
export function useHistory<T>(initial: T) {
  const [state, setState] = useState<{ past: T[]; present: T; future: T[] }>({
    past: [],
    present: initial,
    future: [],
  });
  const last = useRef<{ key: string | undefined; at: number }>({ key: undefined, at: 0 });

  const change = useCallback((recipe: (current: T) => T, key?: string) => {
    const now = Date.now();
    const joins = Boolean(key) && last.current.key === key && now - last.current.at < PAUSE;
    last.current = { key, at: now };
    setState((current) => {
      const next = recipe(current.present);
      if (Object.is(next, current.present)) return current;
      return {
        past:
          joins && current.past.length
            ? current.past
            : [...current.past, current.present].slice(-LIMIT),
        present: next,
        future: [],
      };
    });
  }, []);

  const undo = useCallback(() => {
    last.current = { key: undefined, at: 0 };
    setState((current) =>
      current.past.length
        ? {
            past: current.past.slice(0, -1),
            present: current.past.at(-1) as T,
            future: [current.present, ...current.future],
          }
        : current,
    );
  }, []);

  const redo = useCallback(() => {
    last.current = { key: undefined, at: 0 };
    setState((current) =>
      current.future.length
        ? {
            past: [...current.past, current.present],
            present: current.future[0],
            future: current.future.slice(1),
          }
        : current,
    );
  }, []);

  /** Starts over from a value that did not come from an edit here. */
  const reset = useCallback((value: T) => {
    last.current = { key: undefined, at: 0 };
    setState({ past: [], present: value, future: [] });
  }, []);

  return {
    value: state.present,
    canUndo: state.past.length > 0,
    canRedo: state.future.length > 0,
    change,
    undo,
    redo,
    reset,
  };
}
