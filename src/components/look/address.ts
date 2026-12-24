'use client';

import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';

type Changes<Name extends string> = Partial<Record<Name, string>>;

export type Address<Name extends string> = {
  values: Record<Name, string>;
  /** Shows something else in the same step. */
  show: (changes: Changes<Name>) => void;
  /** A step of its own: Back undoes it. */
  open: (changes: Changes<Name>) => void;
  /** Undoes `open`, or makes these changes where the page was opened like that. */
  close: (changes: Changes<Name>) => void;
};

/**
 * What is open on a page, kept in its address as well: a link opens it, Back closes it, and it is
 * still there after reloading. The page changes at once and asks the server for nothing.
 */
export function useAddress<Name extends string>(names: readonly Name[]): Address<Name> {
  const params = useSearchParams();
  const read = useCallback(
    (query: { get(name: string): string | null }) =>
      Object.fromEntries(names.map((name) => [name, query.get(name) ?? ''])) as Record<
        Name,
        string
      >,
    [names],
  );
  const [values, setValues] = useState(() => read(params));
  useEffect(() => {
    const follow = () => setValues(read(new URLSearchParams(window.location.search)));
    window.addEventListener('popstate', follow);
    return () => window.removeEventListener('popstate', follow);
  }, [read]);
  const actions = useMemo(() => {
    const change = (changes: Changes<Name>, push?: boolean) => {
      const query = new URLSearchParams(window.location.search);
      for (const [name, value] of Object.entries<string | undefined>(changes))
        if (value) query.set(name, value);
        else query.delete(name);
      setValues(read(query));
      return () => {
        const address = `${window.location.pathname}${query.size ? `?${query}` : ''}`;
        const state = { opened: push || window.history.state?.opened };
        window.history[push ? 'pushState' : 'replaceState'](state, '', address);
      };
    };
    return {
      show: (changes: Changes<Name>) => change(changes)(),
      open: (changes: Changes<Name>) => change(changes, true)(),
      close: (changes: Changes<Name>) => {
        const replace = change(changes);
        if (window.history.state?.opened) window.history.back();
        else replace();
      },
    };
  }, [read]);
  return { values, ...actions };
}
