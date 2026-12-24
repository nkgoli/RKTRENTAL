'use client';

import { useState, useTransition } from 'react';
import look from '@/components/look/look.module.css';
import { Alert, Button, ConfirmDialog } from '@/components/ui';
import { cx } from '@/components/ui/cx';
import { fullDay, monthDay, usd } from '@/lib/homes/look';
import type { OfferedLease } from '@/lib/tenant-portal/core';
import { answerOfferAction } from './actions';
import styles from './new-lease.module.css';

type Answer = NonNullable<OfferedLease['answer']>;
const FAILED = 'That didn’t work. Try again.';

/** The new lease a tenant was offered, and their answer to it. */
export function NewLease({
  offer: { id, rentCents, nowCents, from, until, otherwise, answer: given, answered },
  manager,
}: {
  offer: OfferedLease;
  manager: { name: string; email?: string | null };
}) {
  const [answer, setAnswer] = useState(given);
  const [asked, setAsked] = useState<Answer | null>(null);
  const [problem, setProblem] = useState('');
  const [pending, start] = useTransition();
  const term = `${fullDay(from)} – ${fullDay(until)}`;
  const say = (said: Answer) =>
    start(async () => {
      try {
        const refused = await answerOfferAction(id, said);
        setProblem(refused?.problem ?? '');
        if (!refused) setAnswer(said);
      } catch {
        setProblem(FAILED);
      }
      setAsked(null);
    });
  const day = answered ? ` ${monthDay(answered)}` : '';

  return (
    <section id="offer" className={cx('card', styles.offer)} aria-labelledby="offer-title">
      <div className={look.head}>
        <h2 id="offer-title">New lease</h2>
        {answer && (
          <span className={look.mute} role="status">
            {`${answer === 'agreed' ? 'Agreed' : 'Declined'}${day}`}
          </span>
        )}
      </div>
      <p className={styles.rent}>
        <b>{usd(rentCents)}</b> a month
        {rentCents !== nowCents && <span className={look.mute}>{usd(nowCents)} now</span>}
      </p>
      <p>{term}</p>
      {problem && <Alert tone="error">{problem}</Alert>}
      {!answer && (
        <div className={styles.answers}>
          <Button disabled={pending} onClick={() => setAsked('declined')}>
            Decline
          </Button>
          <Button variant="primary" disabled={pending} onClick={() => setAsked('agreed')}>
            Agree
          </Button>
        </div>
      )}
      {answer === 'agreed' && <p className={look.mute}>The lease to sign comes next.</p>}
      {answer === 'declined' && (
        <p className={look.mute}>
          {'Changed your mind? Ask '}
          {manager.email ? <a href={`mailto:${manager.email}`}>{manager.name}</a> : manager.name}.
        </p>
      )}
      <ConfirmDialog
        open={asked === 'agreed'}
        onClose={() => setAsked(null)}
        title="Agree to the new lease?"
        description={`${usd(rentCents)} a month, ${term}`}
        confirmLabel="Agree"
        tone="primary"
        pending={pending}
        onConfirm={() => say('agreed')}
      />
      <ConfirmDialog
        open={asked === 'declined'}
        onClose={() => setAsked(null)}
        title="Decline the new lease?"
        description={otherwise}
        confirmLabel="Decline"
        pending={pending}
        onConfirm={() => say('declined')}
      />
    </section>
  );
}
