'use client';

import { useState } from 'react';
import { addTenantsAction } from '@/app/(manager)/properties/home-actions';
import { shortDay, usd } from '@/lib/homes/look';
import type { Home } from '@/lib/homes/types';
import { ordinal } from '@/lib/lease-create/format';
import { dueSince, nextRentDay, rentDays } from '@/lib/leases/bring-in-fields';
import { dateInput, parseLeaseDate, parseMoney } from '@/lib/leases/core';
import { toCents } from '@/lib/ledger/core';
import { localToday } from '@/lib/local-day';
import look from '../look/look.module.css';
import { useEntry } from '../look/useEntry';
import { Alert, Check, Field, Input, Select, useToast } from '../ui';
import { cx } from '../ui/cx';
import { useEarly } from '../ui/early';
import { LeaseFiles, type LeaseFile } from '../upload/LeaseFiles';
import styles from './homes.module.css';
import { People, usePeople } from './People';
import { useUploaded, type Upload } from './upload';

const DAYS = Array.from({ length: 28 }, (_, index) => index + 1);
const GRACE = [...Array(16).keys(), 20, 30];
const amount = (text: string | undefined) => (Number(text) ? text : undefined);

/**
 * Tenants who live here already, or soon will, with the lease they signed outside the app. Opened to
 * upload that lease, its file comes first.
 */
export function TenantsForm({
  home,
  email,
  upload,
  done,
  cancel,
}: {
  home: Home;
  /** Emails can be sent. */
  email: boolean;
  upload?: Upload;
  done: () => void;
  cancel: () => void;
}) {
  const toast = useToast();
  const before = upload?.terms;
  const [today] = useState(() => localToday());
  const people = usePeople(before?.tenants);
  const several = people.count > 1;
  const [reachable, setReachable] = useState(false);
  const own = useState<LeaseFile[]>([]);
  const [files, choose] = upload ? [upload.files, upload.choose] : own;
  const [terms, setTerms] = useState({
    startDate: before?.startDate ?? '',
    endDate: '',
    monthly: false,
    goesOn: true,
    rent: before?.rent ?? (home.rentCents ? String(home.rentCents / 100) : ''),
    dueDay: before?.rentDueDay ?? 1,
    chargedFrom: '',
  });
  const set = (change: Partial<typeof terms>) => setTerms({ ...terms, ...change });
  const uploaded = useUploaded(
    done,
    upload ? 'Lease saved' : several ? 'Tenants added' : 'Tenant added',
  );
  const { form, problems, message, pending, save, forget } = useEntry({
    noun: upload ? 'lease' : 'tenants',
    id: null,
    onSave: (_, data) => addTenantsAction(home.id, data),
    onSaved: async (_, { leaseId, emails }) => {
      await uploaded(leaseId, files);
      emails.forEach((problem) => toast.error(problem));
    },
  });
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

  const now = parseLeaseDate(today)!;
  const { monthly, dueDay } = terms;
  // They live here, so a lease whose last day has gone by goes on.
  const past = Boolean(terms.endDate && terms.endDate < today);
  const goesOn = monthly || past || terms.goesOn;
  const starts = parseLeaseDate(terms.startDate);
  /** Somebody goes on from the lease before, with the deposit that was paid and the rent settled there. */
  const stays = people.here.length > 0;
  const settled = stays && before?.settledUntil ? parseLeaseDate(before.settledUntil) : null;
  const days = (
    starts ? rentDays(starts, dueDay, now, settled && settled > now ? settled : now) : []
  ).filter((day) => !settled || day > settled);
  const due = dueSince(
    days,
    {
      rentCents: toCents(parseMoney(terms.rent) ?? '0'),
      rentDueDay: dueDay,
      lastDay: goesOn ? null : parseLeaseDate(terms.endDate),
    },
    now,
  );
  const next = stays ? days[0] : nextRentDay(days, now);
  const from = days.map(dateInput).includes(terms.chargedFrom)
    ? terms.chargedFrom
    : next && dateInput(next);
  const grace = [...new Set([...GRACE, before?.graceDays ?? 5])].sort((a, b) => a - b);
  const lease = <LeaseFiles files={files} choose={choose} />;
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
      {upload?.head}
      {message && <Alert tone="error">{message}</Alert>}
      {upload && lease}
      <People known={upload?.known} people={people} problems={problems} forget={forget} />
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
          <Input
            name="deposit"
            inputMode="decimal"
            autoComplete="off"
            placeholder="0.00"
            defaultValue={amount(before?.deposit)}
          />
        </Field>
        {!stays && (
          <div className={styles.tick}>
            <Check name="depositPaid" label="Paid" aria-label="Deposit paid" defaultChecked />
          </div>
        )}
        <Field label="Late after" error={problems.graceDays}>
          <Select name="graceDays" defaultValue={before?.graceDays ?? 5}>
            {grace.map((days) => (
              <option key={days} value={days}>
                {days ? `${days} ${days === 1 ? 'day' : 'days'}` : 'The due day'}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Late fee" error={problems.lateFee}>
          <Input
            name="lateFee"
            inputMode="decimal"
            autoComplete="off"
            placeholder="None"
            defaultValue={amount(before?.lateFee)}
          />
        </Field>
      </div>
      {!upload && lease}
      {email && reachable && (
        <Check
          name="login"
          label={people.rows.length > 1 ? 'Email them logins' : 'Email them a login'}
        />
      )}
      <div className={look.end}>
        <button type="button" className="btn btn-secondary" onClick={cancel}>
          Cancel
        </button>
        <button type="submit" className="btn btn-primary" disabled={pending}>
          {pending ? 'Saving…' : upload ? 'Save lease' : several ? 'Save tenants' : 'Save tenant'}
        </button>
      </div>
    </form>
  );
}
