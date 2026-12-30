'use client';

import { useCallback, useLayoutEffect, useRef, useState, useTransition } from 'react';
import look from '@/components/look/look.module.css';
import { TENANT } from '@/components/shell/nav';
import { useAsked } from '@/components/shell/section';
import { Alert, Button, Dialog } from '@/components/ui';
import { cx } from '@/components/ui/cx';
import { formatUsd } from '@/lib/ledger/core';
import type { Contact } from '@/lib/tenant-portal';
import type { OfferedLease } from '@/lib/tenant-portal/core';
import { Fact, Facts, MonthlyCharges } from '../_components/Facts';
import styles from '../tenant.module.css';
import { answerOfferAction } from './actions';

type Answer = NonNullable<OfferedLease['answer']>;
const SAID: Record<Answer, string> = { agreed: 'Agreed', declined: 'Declined' };

/** The new lease a tenant was offered, and their answer to it. */
export function NewLease({
  offer: { id, rentCents, nowCents, extras, otherwise, answer: given },
  manager,
  says,
}: {
  offer: OfferedLease;
  manager: Pick<Contact, 'name'>;
  /** Its days in words. The last day of the lease they have is empty where that goes on. */
  says: { ends: string; from: string; until: string; answered: string };
}) {
  const [answer, setAnswer] = useState(given);
  const [open, setOpen] = useState(false);
  /** They said no, and are asked once more. */
  const [sure, setSure] = useState(false);
  const [problem, setProblem] = useState('');
  const [pending, start] = useTransition();
  const said = useRef<HTMLSpanElement>(null);
  const show = useCallback(() => {
    setSure(false);
    setProblem('');
    setOpen(true);
  }, []);
  useAsked('#offer', show);
  // The button that opened the dialog goes with the answer, so the focus moves on to the answer.
  const shown = useRef(answer);
  useLayoutEffect(() => {
    if (answer === shown.current) return;
    shown.current = answer;
    said.current?.focus();
  }, [answer]);
  const say = (what: Answer) =>
    start(async () => {
      try {
        const refused = await answerOfferAction(id, what);
        if (refused) return setProblem(refused.problem);
        setAnswer(what);
        setOpen(false);
      } catch {
        setProblem('That didn’t work. Try again.');
      }
    });

  return (
    <section id="offer" className={look.sec} aria-labelledby="offer-title">
      <div className={look.head}>
        <h2 id="offer-title">New lease</h2>
        {answer ? (
          <span className={look.mute} role="status" tabIndex={-1} ref={said}>
            {[SAID[answer], says.answered].filter(Boolean).join(' ')}
          </span>
        ) : (
          <span className={look.mute}>{says.ends}</span>
        )}
      </div>
      <p className={look.line}>
        {formatUsd(rentCents)} a month from {says.from}
      </p>
      {answer === 'agreed' && (
        <p className={cx(look.line, look.mute)}>The lease to sign comes next.</p>
      )}
      {answer === 'declined' && (
        <p className={cx(look.line, look.mute)}>
          <span>
            {'Changed your mind? Ask '}
            <a href={TENANT.messages}>{manager.name}</a>.
          </span>
        </p>
      )}
      {!answer && (
        <Button className={styles.wide} onClick={show}>
          See the offer
        </Button>
      )}
      <Dialog
        open={open && !answer}
        onClose={() => setOpen(false)}
        title={sure ? 'Decline the new lease?' : 'New lease'}
        size="sm"
        footer={
          sure ? (
            <>
              <Button disabled={pending} data-autofocus onClick={() => setSure(false)}>
                Back
              </Button>
              <Button
                variant="danger"
                disabled={pending}
                aria-busy={pending}
                onClick={() => say('declined')}
              >
                Decline
              </Button>
            </>
          ) : (
            <>
              <Button disabled={pending} onClick={() => setSure(true)}>
                Decline
              </Button>
              <Button
                variant="primary"
                disabled={pending}
                aria-busy={pending}
                data-autofocus
                onClick={() => say('agreed')}
              >
                Agree
              </Button>
            </>
          )
        }
      >
        {problem && <Alert tone="error">{problem}</Alert>}
        {sure ? (
          <p>{otherwise}</p>
        ) : (
          <Facts>
            <Fact name="Rent">
              {formatUsd(rentCents)} a month
              {rentCents !== nowCents && <small>{formatUsd(nowCents)} now</small>}
            </Fact>
            {extras.length > 0 && <MonthlyCharges extras={extras} />}
            <Fact name="Starts">{says.from}</Fact>
            <Fact name="Ends">{says.until}</Fact>
          </Facts>
        )}
      </Dialog>
    </section>
  );
}
