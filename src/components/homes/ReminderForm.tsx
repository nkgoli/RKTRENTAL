'use client';

import { useEffect, useId, useRef, useState, useTransition } from 'react';
import {
  dispatchReminder,
  openReminder,
  previewReminder,
} from '@/app/(manager)/notifications/actions';
import { newId } from '@/lib/new-id';
import look from '../look/look.module.css';
import {
  errorMessage,
  NOT_SENT,
  type Channel,
  type Channels,
  type LeaseChoice,
} from '../notifications/model';
import {
  forgetOperation,
  pendingOperations,
  rememberOperation,
} from '../notifications/pending-operation';
import { Alert, Field, Input, Textarea, useToast } from '../ui';
import { cx } from '../ui/cx';
import styles from './homes.module.css';

type Opened = { lease: LeaseChoice; channels: Channels; storageKey: string };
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
  const [problem, setProblem] = useState('');
  /** Nothing can be sent before the earlier one is looked at. */
  const [stuck, setStuck] = useState(false);
  const [pending, start] = useTransition();
  const busy = useRef(false);
  useEffect(() => {
    let shown = true;
    openReminder(lease)
      .then((answer) => {
        if (!shown) return;
        if (!answer.ok) {
          setProblem(errorMessage(answer.error));
          return setStuck(true);
        }
        setOpened(answer.value);
        if (pendingOperations(answer.value.storageKey).some(({ leaseId }) => leaseId === lease)) {
          setProblem('An earlier reminder has not been confirmed.');
          setStuck(true);
        }
      })
      .catch(() => {
        if (!shown) return;
        setProblem('The reminder could not be opened. Try again.');
        setStuck(true);
      });
    return () => {
      shown = false;
    };
  }, [lease]);

  const usable = CHANNELS.filter(
    ({ channel }) =>
      opened?.channels[channel].mode !== 'unavailable' && opened?.lease[channel].recipients.length,
  );
  const channel = usable.find((one) => one.channel === chosen)?.channel ?? usable[0]?.channel;
  const people = channel ? opened!.lease[channel].recipients : [];
  const nameOf = (tenantId: string) =>
    opened?.lease.tenants.find((tenant) => tenant.id === tenantId)?.name ?? 'Tenant';
  const nobody = opened && !stuck && !channel;

  const send = (data: FormData) =>
    start(async () => {
      if (busy.current || !channel || !opened) return;
      busy.current = true;
      setProblem('');
      const draft = {
        recipients: people.map(({ tenantId, subject }) => ({
          tenantId,
          subject: channel === 'EMAIL' ? String(data.get('subject') ?? '') : subject,
          body: String(data.get(`body-${tenantId}`) ?? ''),
        })),
      };
      const operation = { leaseId: lease, previewId: '', key: newId() };
      try {
        const preview = await previewReminder(lease, channel, draft);
        if (!preview.ok) return setProblem(errorMessage(preview.error));
        operation.previewId = preview.value.id;
        rememberOperation(opened.storageKey, operation);
        const sent = await dispatchReminder(operation.previewId, operation.key);
        if (!sent.ok) {
          if (NOT_SENT.includes(sent.error)) forgetOperation(opened.storageKey, lease);
          else setStuck(true);
          return setProblem(errorMessage(sent.error));
        }
        const attempts = sent.value.attempts ?? [];
        if (!attempts.some(({ status }) => ['READY', 'SENDING', 'UNCERTAIN'].includes(status)))
          forgetOperation(opened.storageKey, lease);
        if (attempts.length && attempts.every(({ status }) => status === 'FAILED'))
          return setProblem('The reminder could not be delivered.');
        const test = attempts.length && attempts.every(({ status }) => status === 'MOCK_RECORDED');
        toast.success(test ? 'Reminder recorded, not sent' : 'Reminder sent', {
          label: 'View',
          href: `/notifications?leaseId=${lease}&view=history`,
        });
        done();
      } catch {
        // It may have gone out: the next one waits until that is known.
        setStuck(Boolean(operation.previewId));
        setProblem('The answer never came. Check the reminder before you send another one.');
      } finally {
        busy.current = false;
      }
    });

  return (
    <form
      className={look.form}
      aria-busy={!opened && !problem}
      onSubmit={(event) => {
        event.preventDefault();
        send(new FormData(event.currentTarget));
      }}
    >
      {problem && <Alert tone="error">{problem}</Alert>}
      {nobody && (
        <Alert tone="warning">
          {opened.lease.EMAIL.amountCents > 0
            ? 'None of the tenants can be reached by email or text.'
            : errorMessage('NOT_OVERDUE')}
        </Alert>
      )}
      {channel && !stuck && (
        <>
          {usable.length > 1 && (
            <div className={cx(look.seg, look.wide)} role="radiogroup" aria-label="Send by">
              {usable.map((one) => (
                <label key={one.channel}>
                  <input
                    type="radio"
                    name={id}
                    checked={one.channel === channel}
                    onChange={() => setChosen(one.channel)}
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
            <Field key={`${channel}${tenantId}`} label={`To ${nameOf(tenantId)}`} hint={recipient}>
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
      {!opened && !problem && <div className={cx(look.wait, styles.letter)} />}
      <div className={look.end}>
        {(stuck || nobody) && (
          <a
            className={cx('btn btn-ghost', look.away)}
            href={`/notifications?leaseId=${lease}&view=history`}
          >
            Reminders
          </a>
        )}
        <button type="button" className="btn btn-secondary" onClick={cancel}>
          {stuck || nobody ? 'Back' : 'Cancel'}
        </button>
        {!stuck && !nobody && (
          <button type="submit" className="btn btn-primary" disabled={!channel || pending}>
            {pending ? 'Sending…' : 'Send'}
          </button>
        )}
      </div>
    </form>
  );
}
