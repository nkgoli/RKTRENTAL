'use client';

import { useEffect, useRef, useState } from 'react';
import look from '@/components/look/look.module.css';
import { Icon } from '@/components/shell/Icons';
import { Button } from '@/components/ui/Button';
import { cx } from '@/components/ui/cx';
import { useEarly } from '@/components/ui/early';
import { Field, Switch, Textarea } from '@/components/ui/Forms';
import { callTo } from '@/lib/phone';
import type { Contact } from '@/lib/tenant-portal';
import styles from '../../tenant.module.css';
import { HOW_SOON, KINDS, ROOMS } from '../format';
import { Photos } from './Photos';

const NEEDED = ['category', 'description'] as const;
type Needed = (typeof NEEDED)[number];

/** Everything a manager needs to know to send somebody. */
export function ReportForm({ manager }: { manager: Pick<Contact, 'name' | 'phone'> }) {
  const form = useRef<HTMLFormElement>(null);
  const [where, setWhere] = useState('');
  const [soon, setSoon] = useState('NORMAL');
  const [enter, setEnter] = useState(true);
  const [missing, setMissing] = useState<Needed[]>([]);
  const given = (name: Needed) => setMissing((all) => all.filter((other) => other !== name));
  const [sending, setSending] = useState(false);
  useEarly(form, (early) => {
    setWhere(String(early.get('where') ?? ''));
    setSoon(String(early.get('urgency')));
  });
  // Somebody who comes back with the browser's button can send again.
  useEffect(() => {
    const again = ({ persisted }: PageTransitionEvent) => persisted && setSending(false);
    window.addEventListener('pageshow', again);
    return () => window.removeEventListener('pageshow', again);
  }, []);

  return (
    <form
      ref={form}
      className={styles.page}
      method="post"
      action="/repairs/submit"
      encType="multipart/form-data"
      noValidate
      aria-busy={sending}
      onSubmit={(event) => {
        const answers = new FormData(event.currentTarget);
        const left = NEEDED.filter((name) => !String(answers.get(name) ?? '').trim());
        if (left.length || sending) event.preventDefault();
        else setSending(true);
        if (!left.length) return;
        setMissing(left);
        form.current?.querySelector<HTMLElement>(`[name="${left[0]}"]`)?.focus();
      }}
    >
      <section className={look.sec}>
        <h2 id="kind">What is it?</h2>
        <div
          className={styles.kinds}
          role="radiogroup"
          aria-labelledby="kind"
          aria-describedby={missing.includes('category') ? 'kind-missing' : undefined}
        >
          {KINDS.map(({ name, icon }) => (
            <label key={name} className={styles.kind}>
              <input type="radio" name="category" value={name} onChange={() => given('category')} />
              <Icon name={icon} size={26} weight={1.7} />
              {name}
            </label>
          ))}
        </div>
        {missing.includes('category') && (
          <p id="kind-missing" className={cx('field-error', styles.said)} role="alert">
            Choose what it is.
          </p>
        )}
      </section>
      <section className={look.sec}>
        <h2 id="where">Where?</h2>
        <div className={styles.picks} role="radiogroup" aria-labelledby="where">
          {ROOMS.map((room) => (
            <label key={room} className={look.chip}>
              <input
                type="radio"
                name="where"
                value={room}
                checked={where === room}
                onChange={() => setWhere(room)}
                // The one that was chosen can be taken back.
                onClick={() => where === room && setWhere('')}
              />
              {room}
            </label>
          ))}
        </div>
      </section>
      <section className={look.sec}>
        <Field
          className={styles.note}
          label="What happened?"
          error={
            missing.includes('description') && (
              <span id="text-missing">Describe what happened.</span>
            )
          }
        >
          <Textarea
            name="description"
            rows={2}
            maxLength={2800}
            required
            aria-label="What happened?"
            aria-invalid={missing.includes('description')}
            aria-describedby={missing.includes('description') ? 'text-missing' : undefined}
            onChange={() => given('description')}
          />
        </Field>
        <Photos />
      </section>
      <section className={look.sec}>
        <h2 id="soon">How soon?</h2>
        <div className={styles.picks} role="radiogroup" aria-labelledby="soon">
          {HOW_SOON.map(({ value, label }) => (
            <label key={value} className={look.chip}>
              <input
                type="radio"
                name="urgency"
                value={value}
                checked={soon === value}
                onChange={() => setSoon(value)}
              />
              {label}
            </label>
          ))}
        </div>
        {soon === 'URGENT' && (
          <p className={styles.said} role="status">
            {manager.phone ? (
              <>
                Call {manager.name} too:{' '}
                <a className={look.text} href={callTo(manager.phone)}>
                  {manager.phone}
                </a>
              </>
            ) : (
              'Call your property manager too.'
            )}
          </p>
        )}
      </section>
      <section className={cx(look.sec, styles.switches)}>
        <input type="hidden" name="entry" value={enter ? 'key' : 'home'} />
        <label className={styles.flip}>
          Come in if I’m out
          <Switch on={enter} label="Come in if I’m out" onChange={setEnter} />
        </label>
      </section>
      <div className={styles.foot}>
        <Button type="submit" variant="primary" block disabled={sending}>
          {sending ? 'Sending…' : 'Send'}
        </Button>
      </div>
    </form>
  );
}
