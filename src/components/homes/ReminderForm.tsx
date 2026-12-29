'use client';

import { useEffect, useId, useRef, useState, useTransition } from 'react';
import { openReminder, previewReminder } from '@/app/(manager)/notifications/actions';
import { newId } from '@/lib/new-id';
import look from '../look/look.module.css';
import {
  errorMessage,
  troublesOf,
  type Attempt,
  type Channel,
  type Channels,
  type LeaseChoice,
} from '../notifications/model';
import { sendReminder, type Operation } from '../notifications/send';
import { Alert, Field, Input, Textarea, useToast } from '../ui';
import { cx } from '../ui/cx';
import styles from './homes.module.css';

type Opened = { lease: LeaseChoice; channels: Channels };
type Said = { tone: 'warning' | 'error'; text: string };
const CHANNELS: { channel: Channel; name: string }[] = [
  { channel: 'EMAIL', name: 'Email' },
  { channel: 'SMS', name: 'Text' },
];

/** The reminder a tenant gets about late rent, to read and change before it is sent. */
export function ReminderForm({
  lease,
  done,
  cancel,
}: {
  lease: string;
  done: () => void;
  cancel: () => void;
}) {
  const toast = useToast();
  const id = useId();
  const [opened, setOpened] = useState<Opened | null>(null);
  const [chosen, setChosen] = useState<Channel>('EMAIL');
  const [said, setSaid] = useState<Said | null>(null);
  /** It couldn't be opened, so there is nothing to send. */
  const [shut, setShut] = useState(false);
  /** Asked, and it is to go out all the same. */
  const [again, setAgain] = useState(false);
  /** Who is still to get it, once others did. */
  const [left, setLeft] = useState<string[] | null>(null);
  /** Sent, and nobody knows what became of it. */
  const [unknown, setUnknown] = useState<(Operation & { about: string }) | null>(null);
  const [pending, start] = useTransition();
  const busy = useRef(false);
  useEffect(() => {
    let shown = true;
    openReminder(lease)
      .catch(() => null)
      .then((answer) => {
        if (!shown) return;
        if (answer?.ok) return setOpened(answer.value);
        setSaid({ tone: 'error', text: errorMessage(answer?.error) });
        setShut(true);
      });
    return () => {
      shown = false;
    };
  }, [lease]);

  const to = (channel: Channel) =>
    opened?.lease[channel].recipients.filter(({ tenantId }) => !left || left.includes(tenantId)) ??
    [];
  const usable = CHANNELS.filter(
    ({ channel }) => opened?.channels[channel].mode !== 'unavailable' && to(channel).length,
  );
  const channel = usable.find((one) => one.channel === chosen)?.channel ?? usable[0]?.channel;
  const people = channel ? to(channel) : [];
  const nameOf = (tenantId: string) =>
    opened?.lease.tenants.find((tenant) => tenant.id === tenantId)?.name ?? 'Tenant';
  const nobody = opened && !shut && !channel;
  const history = `/notifications?leaseId=${lease}&view=history`;

  /** The letter names the balance, so it is written anew once that has changed. */
  async function reopen() {
    const answer = await openReminder(lease).catch(() => null);
    if (answer?.ok) setOpened(answer.value);
    else setShut(true);
    setSaid({ tone: 'error', text: errorMessage(answer?.ok ? 'STALE_PREVIEW' : answer?.error) });
  }

  function tell(attempts: Attempt[]) {
    const troubles = troublesOf(attempts, nameOf);
    if (troubles.length) {
      const failed = troubles.some(({ unsure }) => !unsure);
      setLeft(troubles.map(({ tenantId }) => tenantId));
      setAgain(troubles.some(({ unsure }) => unsure));
      return setSaid({
        tone: failed ? 'error' : 'warning',
        text: troubles.map(({ text }) => text).join(' '),
      });
    }
    const test = attempts.every(({ status }) => status === 'MOCK_RECORDED');
    toast.success(test ? 'Reminder recorded, not sent' : 'Reminder sent', {
      label: 'View',
      href: history,
    });
    done();
  }

  const send = (data: FormData) =>
    start(async () => {
      if (busy.current || !channel || !opened) return;
      busy.current = true;
      const draft = {
        recipients: people.map(({ tenantId, subject }) => ({
          tenantId,
          subject: channel === 'EMAIL' ? String(data.get('subject') ?? '') : subject,
          body: String(data.get(`body-${tenantId}`) ?? ''),
        })),
      };
      const about = JSON.stringify([channel, draft]);
      try {
        let operation = unknown?.about === about ? unknown : null;
        if (!operation) {
          const preview = await previewReminder(lease, channel, draft).catch(() => null);
          if (!preview?.ok) return setSaid({ tone: 'error', text: errorMessage(preview?.error) });
          const { id: previewId, snapshot } = preview.value;
          if (snapshot.amountCents !== opened.lease[channel].amountCents) return await reopen();
          operation = { previewId, key: newId(), about };
        }
        const answer = await sendReminder(operation, again);
        setUnknown('unanswered' in answer ? operation : null);
        if ('sent' in answer) return tell(answer.sent.attempts ?? []);
        if ('refused' in answer && answer.stale) return await reopen();
        if ('asked' in answer) {
          setAgain(true);
          return setSaid({ tone: 'warning', text: answer.asked });
        }
        const text = 'refused' in answer ? answer.refused : answer.unanswered;
        setSaid({ tone: 'error', text });
      } finally {
        busy.current = false;
      }
    });

  return (
    <form
      className={look.form}
      aria-busy={!opened && !said}
      onSubmit={(event) => {
        event.preventDefault();
        send(new FormData(event.currentTarget));
      }}
    >
      {said && !nobody && <Alert tone={said.tone}>{said.text}</Alert>}
      {nobody && (
        <Alert tone="warning">
          {opened.lease.EMAIL.amountCents > 0
            ? 'None of the tenants can be reached by email or text.'
            : errorMessage('NOT_OVERDUE')}
        </Alert>
      )}
      {channel && !shut && (
        <>
          {usable.length > 1 && (
            <div className={cx(look.seg, look.wide)} role="radiogroup" aria-label="Send by">
              {usable.map((one) => (
                <label key={one.channel}>
                  <input
                    type="radio"
                    name={id}
                    checked={one.channel === channel}
                    onChange={() => {
                      setChosen(one.channel);
                      setAgain(false);
                      setSaid(null);
                    }}
                  />
                  {one.name}
                </label>
              ))}
            </div>
          )}
          {opened!.channels[channel].mode === 'sandbox' && (
            <Alert tone="info">Test mode: it is recorded, not sent.</Alert>
          )}
          {channel === 'EMAIL' && (
            <Field label="Subject">
              <Input
                name="subject"
                autoComplete="off"
                maxLength={200}
                defaultValue={people[0].subject}
                required
              />
            </Field>
          )}
          {people.map(({ tenantId, recipient, body }) => (
            <Field
              key={`${channel}${tenantId}${body}`}
              label={`To ${nameOf(tenantId)}`}
              hint={recipient}
            >
              <Textarea
                name={`body-${tenantId}`}
                className={styles.letter}
                maxLength={2000}
                defaultValue={body}
                required
              />
            </Field>
          ))}
        </>
      )}
      {!opened && !said && <div className={cx(look.wait, styles.letter)} />}
      <div className={look.end}>
        {(shut || nobody || again) && (
          <a className={cx('btn btn-ghost', look.away)} href={history}>
            Reminders
          </a>
        )}
        <button
          type="button"
          className="btn btn-secondary"
          onClick={left || nobody ? done : cancel}
        >
          {shut || nobody ? 'Back' : 'Cancel'}
        </button>
        {!shut && !nobody && (
          <button type="submit" className="btn btn-primary" disabled={!channel || pending}>
            {pending
              ? 'Sending…'
              : said?.tone === 'error'
                ? 'Try again'
                : again
                  ? 'Send again'
                  : 'Send'}
          </button>
        )}
      </div>
    </form>
  );
}
