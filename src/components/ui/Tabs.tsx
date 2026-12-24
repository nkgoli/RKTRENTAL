'use client';

import Link from 'next/link';
import { useEffect, useRef, type ReactNode } from 'react';
import { cx } from './cx';

export type TabItem = { label: string; href: string; active?: boolean; count?: number };

/**
 * When a strip is wider than its container (phone) the active tab is scrolled into view and the
 * strip fades at its scrollable edge instead of showing a bare scrollbar.
 */
function useStrip(items?: TabItem[]) {
  const nav = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = nav.current;
    if (!el) return;
    const update = () => {
      const scrollable = el.scrollWidth > el.clientWidth + 1;
      const atEnd = el.scrollLeft + el.clientWidth >= el.scrollWidth - 1;
      el.dataset.overflow = scrollable ? (atEnd ? 'start' : 'end') : 'none';
    };
    const active = el.querySelector('[aria-current="page"]')?.getBoundingClientRect();
    if (active) {
      // Moves the strip alone: `scrollIntoView` would also scroll the page to a strip further down.
      const strip = el.getBoundingClientRect();
      el.scrollLeft += active.left + active.width / 2 - (strip.left + strip.width / 2);
    }
    update();
    el.addEventListener('scroll', update, { passive: true });
    const ro = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(update);
    ro?.observe(el);
    return () => {
      el.removeEventListener('scroll', update);
      ro?.disconnect();
    };
  }, [items]);
  return nav;
}

/** Links to the parts of one page, in a strip like the tabs. */
export function JumpLinks({ label, children }: { label: string; children: ReactNode }) {
  const nav = useStrip();
  return (
    <nav className="tabs" aria-label={label} ref={nav}>
      {children}
    </nav>
  );
}

/** Underline tabs. */
export function Tabs({ items, label = 'Sections' }: { items: TabItem[]; label?: string }) {
  const nav = useStrip(items);
  return (
    <nav className="tabs" aria-label={label} ref={nav}>
      {items.map((t) => (
        <Link
          key={t.href}
          href={t.href}
          className={cx(t.active && 'active')}
          aria-current={t.active ? 'page' : undefined}
        >
          {t.label}
          {t.count !== undefined && <span className="count">{t.count}</span>}
        </Link>
      ))}
    </nav>
  );
}
