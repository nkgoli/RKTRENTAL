'use client';

import { createContext, useContext, useEffect } from 'react';
import type { HomeKind } from '../art/HomeArt';
import type { ManagerAction } from './nav';

export type PageHeaderConfig = {
  title?: string;
  /** One short line under the title: "Whole property · Revision 0 · Unsaved changes". */
  meta?: string;
  /** Back link rendered above the title. */
  back?: { href: string; label: string };
  actions?: ManagerAction[];
  /** Shows this home beside the title instead of the page's icon. */
  home?: { seed: string; kind: HomeKind };
};

export type Setter = (config: PageHeaderConfig | null) => void;

export const PageHeaderContext = createContext<Setter>(() => {});

/** Render inside a manager page to set its own topbar title, meta line, back link and actions. */
export function PageHeader({ title, meta, back, actions, home }: PageHeaderConfig) {
  const set = useContext(PageHeaderContext);
  const key = JSON.stringify(actions ?? null);
  const backKey = JSON.stringify(back ?? null);
  const homeKey = JSON.stringify(home ?? null);
  useEffect(() => {
    set({
      title,
      meta,
      back: backKey === 'null' ? undefined : JSON.parse(backKey),
      actions: key === 'null' ? undefined : JSON.parse(key),
      home: homeKey === 'null' ? undefined : JSON.parse(homeKey),
    });
    return () => set(null);
  }, [set, title, meta, key, backKey, homeKey]);
  return null;
}
