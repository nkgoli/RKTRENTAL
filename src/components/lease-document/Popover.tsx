'use client';

import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { cx } from '@/components/ui/cx';
import styles from './document.module.css';

const GAP = 6;
const EDGE = 12;

export type Anchor = Element | DOMRect;

const rectOf = (anchor: Anchor): DOMRect | null =>
  anchor instanceof Element
    ? anchor.isConnected
      ? anchor.getBoundingClientRect()
      : null
    : anchor;

/**
 * A small panel beside a chip, a button or the caret. It stays inside the viewport, follows an
 * element while the page scrolls, and closes on Escape or a click elsewhere.
 */
export function Popover({
  anchor,
  label,
  onClose,
  children,
  className,
}: {
  anchor: Anchor;
  label: string;
  /** `escaped` is true for the Escape key, when focus should go back where it was. */
  onClose: (escaped: boolean) => void;
  children: ReactNode;
  className?: string;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  useLayoutEffect(() => {
    close.current = onClose;
  });

  useLayoutEffect(() => {
    const el = panel.current;
    if (!el) return;
    const place = () => {
      const at = rectOf(anchor);
      if (!at) return close.current(false);
      const { clientWidth, clientHeight } = document.documentElement;
      el.style.maxHeight = '';
      const { width, height } = el.getBoundingClientRect();
      const below = clientHeight - at.bottom - GAP - EDGE;
      const above = at.top - GAP - EDGE;
      const up = height > below && above > below;
      const room = Math.max(160, up ? above : below);
      el.style.maxHeight = `${room}px`;
      el.style.left = `${Math.max(EDGE, Math.min(at.left, clientWidth - EDGE - width))}px`;
      el.style.top = `${up ? at.top - GAP - Math.min(height, room) : at.bottom + GAP}px`;
    };
    place();
    let frame = 0;
    const follow = (event: Event) => {
      if (event.target instanceof Node && el.contains(event.target)) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(place);
    };
    window.addEventListener('scroll', follow, true);
    window.addEventListener('resize', follow);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', follow, true);
      window.removeEventListener('resize', follow);
    };
  }, [anchor]);

  useEffect(() => {
    const outside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (panel.current?.contains(target)) return;
      // The control that opened this closes it itself.
      if (anchor instanceof Element && anchor.contains(target)) return;
      close.current(false);
    };
    document.addEventListener('pointerdown', outside, true);
    return () => document.removeEventListener('pointerdown', outside, true);
  }, [anchor]);

  return (
    <div
      ref={panel}
      role="dialog"
      aria-label={label}
      className={cx(styles.popover, className)}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        onClose(true);
      }}
    >
      {children}
    </div>
  );
}
