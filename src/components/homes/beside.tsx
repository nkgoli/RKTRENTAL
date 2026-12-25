'use client';

import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react';
import type { Look } from '@/lib/homes/look';
import type { Homes } from '@/lib/homes/types';
import type { Address } from '../look/address';
import { useGo } from '../shell/go';
import { HomePanel, type HomeForm } from './HomePanel';
import { HomePicker, type Added } from './HomePicker';

type Name = 'home' | 'form' | 'add';
/** The panel that is open, and nothing else, is what Back closes. */
const SHUT = { home: '', form: '', add: '' };

const isForm = (value: string): value is HomeForm['kind'] =>
  value === 'payment' || value === 'repair' || value === 'reminder' || value === 'tenants';
/** What a home is chosen for first. */
const isAdded = (value: string): value is Added =>
  value === 'payment' || value === 'repair' || value === 'tenants';

/** The home that is open beside a place, or the choice of one that something is added to. */
export function useBeside<Names extends string>({
  names,
  address: { values, show, open, close },
  homes,
  seen,
  vendors,
  email,
  reload,
}: {
  /** Everything the place keeps in its address. */
  names: readonly (Names | Name)[];
  address: Address<Names | Name>;
  homes: Homes;
  /** What the panel's head and its buttons are about. */
  seen: Look;
  /** Names of those who do repairs. */
  vendors: string[];
  /** Emails can be sent. */
  email: boolean;
  /** Loads the homes again after something was saved. */
  reload: () => Promise<void>;
}) {
  type Changes = Parameters<typeof show>[0];
  const [form, setForm] = useState<HomeForm | null>(() =>
    isForm(values.form) ? { kind: values.form, home: values.home } : null,
  );
  const building = homes.buildings.find((one) => one.homes.some(({ id }) => id === values.home));
  const home = building?.homes.find(({ id }) => id === values.home);
  const adding = isAdded(values.add) ? values.add : null;

  // Only what was asked for by a link; it is not asked again after reloading.
  useEffect(() => {
    if (values.form) show({ form: '' } as Changes);
  }, [show, values.form]);
  // Find and Add lead to a home from everywhere. From here there is nowhere to go.
  const go = useCallback(
    (query: URLSearchParams) => {
      const next = Object.fromEntries(names.map((name) => [name, query.get(name) ?? '']));
      const { home: id, form: kind } = next;
      if (!id && !next.add) return false;
      setForm(isForm(kind) ? { kind, home: id } : null);
      (window.history.state?.opened ? show : open)({ ...next, form: '' } as Changes);
      return true;
    },
    [names, open, show],
  );
  useGo('/properties', go);

  // Closing it leaves the keyboard where it was opened from.
  const from = useRef<Element | null>(null);
  const last = useRef('');
  useEffect(() => {
    const at = document.querySelector(`[data-home="${CSS.escape(values.home || last.current)}"]`);
    if (last.current && !values.home && document.activeElement === document.body) {
      const back = from.current?.isConnected ? from.current : at;
      (back as HTMLElement | null)?.focus({ preventScroll: true });
    }
    // The buildings move together to make room for the panel.
    if (values.home !== last.current) at?.scrollIntoView?.({ block: 'nearest' });
    last.current = values.home;
  }, [values.home]);

  const openHome = (id: string, next?: Omit<HomeForm, 'home'>, also?: Changes) => {
    from.current = document.activeElement === document.body ? null : document.activeElement;
    setForm(next ? { ...next, home: id } : null);
    (home || adding ? show : open)({ ...SHUT, ...also, home: id } as Changes);
  };
  const shut = () => close(SHUT as Changes);
  return {
    openHome,
    /** For a link to a home that opens it here. */
    follow: (id: string, also?: Changes) => (event: MouseEvent) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      openHome(id, undefined, also);
    },
    beside:
      home && building ? (
        <HomePanel
          key={home.id}
          home={home}
          building={building}
          homes={homes}
          seen={seen}
          vendors={vendors}
          email={email}
          form={form?.home === home.id ? form : null}
          setForm={setForm}
          reload={reload}
          close={shut}
        />
      ) : adding ? (
        <HomePicker
          key={adding}
          adding={adding}
          homes={homes}
          pick={(id) => openHome(id, { kind: adding })}
          close={shut}
        />
      ) : null,
  };
}
