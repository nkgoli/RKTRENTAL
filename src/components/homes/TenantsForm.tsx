'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import { addTenantsAction } from '@/app/(manager)/properties/home-actions';
import { shortDay, usd } from '@/lib/homes/look';
import type { Home } from '@/lib/homes/types';
import { ordinal } from '@/lib/lease-create/format';
import {
  dueSince,
  nextRentDay,
  rentDays,
  type SignedLeaseProblems,
} from '@/lib/leases/bring-in-fields';
import { dateInput, parseLeaseDate, parseMoney } from '@/lib/leases/core';
import { toCents } from '@/lib/ledger/core';
import { localToday } from '@/lib/local-day';
import { MAX_FILE_BYTES } from '@/lib/storage/types';
import look from '../look/look.module.css';
import { Icon } from '../shell/Icons';
import { Alert, Check, Field, Input, Select, useToast } from '../ui';
import { cx } from '../ui/cx';
import { useEarly } from '../ui/early';
import styles from './homes.module.css';

const DAYS = Array.from({ length: 28 }, (_, index) => index + 1);
const GRACE = [...Array(16).keys(), 20, 30];
const FILES = ['.pdf', '.doc', '.docx', '.jpg', '.jpeg', '.png', '.heic', '.heif'];

/** Tenants who live here already, or soon will, with the lease they signed outside the app. */
export function TenantsForm({
  home,
  email,
  done,
  cancel,
}: {
  home: Home;
  /** Emails can be sent. */
  email: boolean;
  done: () => void;
  cancel: () => void;
}) {
  const toast = useToast();
  const form = useRef<HTMLFormElement>(null);
  const [today] = useState(() => localToday());
  const [people, setPeople] = useState([0]);
  const [reachable, setReachable] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [terms, setTerms] = useState({
    startDate: '',
    endDate: '',
    monthly: false,
    goesOn: true,
    rent: home.rentCents ? String(home.rentCents / 100) : '',
    dueDay: 1,
    chargedFrom: '',
  });
  const set = (change: Partial<typeof terms>) => setTerms({ ...terms, ...change });
  const hasEmail = (typed: FormData) =>
    setReachable(typed.getAll('email').some((email) => email !== ''));
  // A link opens this form as well.
  useEarly(form, (early) => {
    const text = (name: string) => String(early.get(name) ?? '');
    set({
      startDate: text('startDate'),
      endDate: text('endDate'),
      monthly: early.has('monthly'),
      goesOn: early.has('goesOn'),
      rent: text('monthlyRent'),
      dueDay: Number(early.get('rentDueDay')),
    });
    hasEmail(early);
  });
  const [problems, setProblems] = useState<SignedLeaseProblems>({});
  const [message, setMessage] = useState('');
  const [pending, start] = useTransition();
  const busy = useRef(false);
  useEffect(() => {
    form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [problems]);
  const added = useRef(false);
  const another = useRef<HTMLButtonElement>(null);
  const change = (next: number[]) => {
    added.current = next.length > people.length;
    setPeople(next);
    setProblems({});
  };

  const now = parseLeaseDate(today)!;
  const { monthly, dueDay } = terms;
  // They live here, so a lease whose last day has gone by goes on.
  const past = Boolean(terms.endDate && terms.endDate < today);
  const goesOn = monthly || past || terms.goesOn;
  const starts = parseLeaseDate(terms.startDate);
  const days = starts ? rentDays(starts, dueDay, now) : [];
  const due = dueSince(
    days,
    {
      rentCents: toCents(parseMoney(terms.rent) ?? '0'),
      rentDueDay: dueDay,
      lastDay: goesOn ? null : parseLeaseDate(terms.endDate),
    },
    now,
  );
  const next = nextRentDay(days, now);
  const from = days.map(dateInput).includes(terms.chargedFrom)
    ? terms.chargedFrom
    : next && dateInput(next);

  const save = (data: FormData) =>
    start(async () => {
      if (busy.current) return;
      busy.current = true;
      setMessage('');
      try {
        const saved = await addTenantsAction(home.id, data);
        if ('problems' in saved) {
          setProblems(saved.problems);
          setMessage(saved.message ?? '');
          return;
        }
        const view = { label: 'View', href: `/leases/${saved.leaseId}` };
        const lost = file && !(await upload(saved.leaseId, file));
        toast.success(people.length > 1 ? 'Tenants added' : 'Tenant added', view);
        if (lost)
          toast.push({ tone: 'error', message: 'The file could not be uploaded.', action: view });
        saved.emails.forEach((problem) => toast.error(problem));
        done();
      } catch {
        setMessage('The tenants could not be saved. Try again.');
      } finally {
        busy.current = false;
      }
    });
  return (
    <form
      ref={form}
      className={look.form}
      noValidate
      onChange={() => hasEmail(new FormData(form.current!))}
      onSubmit={(event) => {
        event.preventDefault();
        save(new FormData(event.currentTarget));
      }}
    >
      {message && <Alert tone="error">{message}</Alert>}
      {people.map((person, index) => (
        <div
          key={person}
          className={cx(look.two, index > 0 && styles.also)}
          role="group"
          aria-label={people.length > 1 ? `Tenant ${index + 1}` : 'Tenant'}
        >
          <Field label="Name" error={problems[`name${index}`]} className={styles.whole}>
            <input
              ref={(field) => {
                if (!field || !added.current || index !== people.length - 1) return;
                added.current = false;
                field.focus();
              }}
              name="name"
              autoComplete="off"
              maxLength={120}
              required
            />
          </Field>
          {index > 0 && (
            <button
              type="button"
              className={cx(look.ghost, styles.less)}
              aria-label={`Remove tenant ${index + 1}`}
              onClick={() => {
                change(people.filter((one) => one !== person));
                another.current?.focus();
              }}
            >
              <Icon name="close" size={18} />
            </button>
          )}
          <Field label="Email" error={problems[`email${index}`]}>
            <Input name="email" type="email" autoComplete="off" maxLength={254} />
          </Field>
          <Field label="Phone" error={problems[`phone${index}`]}>
            <Input name="phone" type="tel" autoComplete="off" />
          </Field>
        </div>
      ))}
      <button
        ref={another}
        type="button"
        className={cx(look.text, styles.another)}
        onClick={() => change([...people, Math.max(...people) + 1])}
      >
        Another tenant
      </button>
      <div className={cx(look.two, styles.also)}>
        <Field label="Starts" error={problems.startDate}>
          <Input
            name="startDate"
            type="date"
            value={terms.startDate}
            onChange={(event) => set({ startDate: event.target.value })}
            required
          />
        </Field>
        {!monthly && (
          <Field label="Ends" error={problems.endDate}>
            <Input
              name="endDate"
              type="date"
              min={terms.startDate || undefined}
              value={terms.endDate}
              onChange={(event) => set({ endDate: event.target.value })}
              required
            />
          </Field>
        )}
      </div>
      <div className={styles.ticks}>
        <Check
          name="monthly"
          label="Month to month"
          checked={monthly}
          onChange={(event) => set({ monthly: event.target.checked })}
        />
        {!monthly && (
          <Check
            name="goesOn"
            label="Continues after the end date"
            checked={goesOn}
            disabled={past}
            onChange={(event) => set({ goesOn: event.target.checked })}
          />
        )}
      </div>
      <div className={cx(look.two, styles.also)}>
        <Field label="Each month" error={problems.monthlyRent}>
          <Input
            name="monthlyRent"
            inputMode="decimal"
            autoComplete="off"
            placeholder="0.00"
            value={terms.rent}
            onChange={(event) => set({ rent: event.target.value })}
            required
          />
        </Field>
        <Field label="Due on the" error={problems.rentDueDay}>
          <Select
            name="rentDueDay"
            value={dueDay}
            onChange={(event) => set({ dueDay: Number(event.target.value) })}
          >
            {DAYS.map((day) => (
              <option key={day} value={day}>
                {ordinal(day)}
              </option>
            ))}
          </Select>
        </Field>
        {from && (
          <Field label="Charge rent from" error={problems.chargedFrom} className={styles.whole}>
            <Select
              name="chargedFrom"
              value={from}
              onChange={(event) => set({ chargedFrom: event.target.value })}
            >
              {days
                .map((day, index) => (
                  <option key={dateInput(day)} value={dateInput(day)}>
                    {[shortDay(dateInput(day), today), due[index] > 0 && `${usd(due[index])} due`]
                      .filter(Boolean)
                      .join(' · ')}
                  </option>
                ))
                .reverse()}
            </Select>
          </Field>
        )}
        <Field label="Deposit" error={problems.deposit}>
          <Input name="deposit" inputMode="decimal" autoComplete="off" placeholder="0.00" />
        </Field>
        <div className={styles.tick}>
          <Check name="depositPaid" label="Paid" aria-label="Deposit paid" defaultChecked />
        </div>
        <Field label="Late after" error={problems.graceDays}>
          <Select name="graceDays" defaultValue="5">
            {GRACE.map((days) => (
              <option key={days} value={days}>
                {days ? `${days} ${days === 1 ? 'day' : 'days'}` : 'The due day'}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Late fee" error={problems.lateFee}>
          <Input name="lateFee" inputMode="decimal" autoComplete="off" placeholder="None" />
        </Field>
      </div>
      <LeaseFile file={file} choose={setFile} />
      {email && reachable && (
        <Check
          name="login"
          label={people.length > 1 ? 'Email them logins' : 'Email them a login'}
        />
      )}
      <div className={look.end}>
        <button type="button" className="btn btn-secondary" onClick={cancel}>
          Cancel
        </button>
        <button type="submit" className="btn btn-primary" disabled={pending}>
          {pending ? 'Saving…' : people.length > 1 ? 'Save tenants' : 'Save tenant'}
        </button>
      </div>
    </form>
  );
}

/** The lease as it was signed. It goes up once the lease it belongs to is saved. */
function LeaseFile({ file, choose }: { file: File | null; choose: (file: File | null) => void }) {
  const field = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState('');
  return (
    <div className={styles.file}>
      <label className="btn btn-secondary">
        {file ? 'Change file' : 'Upload lease'}
        <input
          ref={field}
          type="file"
          accept={FILES.join(',')}
          onChange={(event) => {
            const chosen = event.target.files?.[0];
            if (!chosen) return;
            const known = FILES.some((ending) => chosen.name.toLowerCase().endsWith(ending));
            setProblem(
              !known
                ? 'Choose a PDF, a Word file or a photo.'
                : chosen.size > MAX_FILE_BYTES
                  ? 'This file is larger than 25 MB.'
                  : '',
            );
            choose(known && chosen.size <= MAX_FILE_BYTES ? chosen : null);
          }}
        />
      </label>
      {file && (
        <>
          <span>{file.name}</span>
          <button
            type="button"
            className={look.ghost}
            aria-label="Remove file"
            onClick={() => {
              choose(null);
              if (field.current) field.current.value = '';
              field.current?.focus();
            }}
          >
            <Icon name="close" size={18} />
          </button>
        </>
      )}
      {problem && (
        <span className="field-error" role="alert">
          {problem}
        </span>
      )}
    </div>
  );
}

async function upload(leaseId: string, file: File): Promise<boolean> {
  const body = new FormData();
  body.set('file', file);
  body.set('targetType', 'lease');
  body.set('targetId', leaseId);
  body.set('kind', 'LEASE');
  return fetch('/api/files', { method: 'POST', body }).then(
    ({ ok }) => ok,
    () => false,
  );
}
