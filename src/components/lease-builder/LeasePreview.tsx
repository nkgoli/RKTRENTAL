'use client';

import { useEffect, useMemo, useRef, type ComponentProps } from 'react';
import { LeaseSheet } from '@/components/lease-document/LeaseSheet';
import ws from '@/components/lease-document/workspace.module.css';

/** The lease as it reads now. The clause that states what is being changed is in view and marked. */
export function LeasePreview({
  shows,
  terms,
  ...sheet
}: Omit<ComponentProps<typeof LeaseSheet>, 'on' | 'shows'> & {
  /** Fields and conditions the control in use sets, separated by spaces. */
  shows: string;
}) {
  const pane = useRef<HTMLDivElement>(null);
  const tokens = useMemo(() => new Set(shows.split(' ').filter(Boolean)), [shows]);
  const on =
    terms.find(
      (term) =>
        tokens.has(term.includeWhen) ||
        [...tokens].some((token) => term.source.includes(`{{${token}}}`)),
    )?.id ?? null;

  useEffect(() => {
    if (!tokens.size) pane.current?.scrollTo?.({ top: 0 });
    if (!on) return;
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    pane.current
      ?.querySelector(`[data-clause="${CSS.escape(on)}"]`)
      ?.scrollIntoView?.({ block: 'center', behavior: still ? 'instant' : 'smooth' });
  }, [on, tokens]);

  return (
    <div ref={pane} className={ws.canvas} role="region" aria-label="Lease preview" tabIndex={0}>
      <LeaseSheet {...sheet} terms={terms} on={on} shows={tokens} />
    </div>
  );
}
