'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

export type SaveOutcome<C> = { ok: true } | { error: string } | { conflict: C };
export type SaveStatus = 'saved' | 'waiting' | 'saving' | 'failed' | 'conflict';

const PAUSE = 800;
/** Someone who never stops typing still gets saved this often. */
const LONGEST = 5000;

/**
 * Saves `value` shortly after it changes, one request at a time and always the newest value.
 * A failed save keeps everything on screen and is tried again on the next edit, when the
 * connection comes back, or on `flush`. After a conflict nothing is sent until someone chooses.
 */
export function useAutosave<T, C = never>(
  value: T,
  save: (value: T) => Promise<SaveOutcome<C>>,
) {
  const [status, setStatus] = useState<SaveStatus>('saved');
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState<C | null>(null);
  const newest = useRef(value);
  const stored = useRef(value);
  const held = useRef(false);
  const running = useRef<Promise<boolean> | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const waitingSince = useRef(0);
  const saver = useRef(save);
  useLayoutEffect(() => {
    saver.current = save;
  });

  /** Sends whatever is unsaved now. Resolves to whether everything reached the server. */
  const flush = useCallback((): Promise<boolean> => {
    clearTimeout(timer.current);
    if (running.current) return running.current;
    const run = async () => {
      while (!Object.is(newest.current, stored.current)) {
        if (held.current) return false;
        const sending = newest.current;
        waitingSince.current = 0;
        setStatus('saving');
        let outcome: SaveOutcome<C>;
        try {
          outcome = await saver.current(sending);
        } catch {
          outcome = { error: 'Your changes could not be saved.' };
        }
        if ('conflict' in outcome) {
          held.current = true;
          setConflict(outcome.conflict);
          setStatus('conflict');
          return false;
        }
        if ('error' in outcome) {
          setError(outcome.error);
          setStatus('failed');
          return false;
        }
        stored.current = sending;
      }
      setError('');
      setStatus('saved');
      return true;
    };
    running.current = run().finally(() => {
      running.current = null;
    });
    return running.current;
  }, []);

  useEffect(() => {
    newest.current = value;
    if (Object.is(value, stored.current) || held.current) return;
    if (!running.current) setStatus('waiting');
    const now = Date.now();
    waitingSince.current ||= now;
    const wait = Math.max(0, Math.min(PAUSE, waitingSince.current + LONGEST - now));
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), wait);
  }, [value, flush]);

  // Leaving the page sends what is still waiting.
  useEffect(() => () => void flush(), [flush]);

  const unsaved = status !== 'saved';
  useEffect(() => {
    if (!unsaved) return;
    const warn = (event: BeforeUnloadEvent) => {
      // Everything may have been stored a moment before the page says so.
      if (!Object.is(newest.current, stored.current)) event.preventDefault();
    };
    const retry = () => void flush();
    window.addEventListener('beforeunload', warn);
    window.addEventListener('online', retry);
    return () => {
      window.removeEventListener('beforeunload', warn);
      window.removeEventListener('online', retry);
    };
  }, [unsaved, flush]);

  /** The server already has this value, for example after loading someone else's version. */
  const adopt = useCallback((next: T) => {
    clearTimeout(timer.current);
    newest.current = next;
    stored.current = next;
    held.current = false;
    setConflict(null);
    setError('');
    setStatus('saved');
  }, []);

  /** Settles a conflict in favour of what is on screen. */
  const overwrite = useCallback(() => {
    held.current = false;
    setConflict(null);
    return flush();
  }, [flush]);

  /** Another request found a newer copy on the server. */
  const dispute = useCallback((theirs: C) => {
    held.current = true;
    setConflict(theirs);
    setStatus('conflict');
  }, []);

  return { status, error, conflict, flush, adopt, overwrite, dispute };
}
