'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useId, useRef, useState, type ChangeEvent } from 'react';
import look from '@/components/look/look.module.css';
import { useEntry } from '@/components/look/useEntry';
import { Alert, Button, Check, Dialog, Field, Input, Select, cx, useToast } from '@/components/ui';
import { shortDay, usd } from '@/lib/homes/look';
import { ordinal } from '@/lib/lease-create/format';
import { parseLeaseDate } from '@/lib/leases/core';
import {
  changedTerms,
  DUE_DAYS,
  FROM_START,
  graceChoices,
  graceText,
  RENT,
  type FieldProblems,
  type TermName,
  type TermValues,
} from '@/lib/leases/term-fields';
import { endsMidMonth } from '@/lib/ledger/lease-setup';
import { Ask } from './Ask';
import styles from './terms.module.css';
import { changeTermsAction, removeRentChangeAction, type Owed } from './terms-actions';

type TermsProps = {
  leaseId: string;
  /** What the lease says. */
  values: TermValues;
  /** Besides its start, the days another rent can count from. */
  days: string[];
  /** The one of them that is meant most of the time. Null for the start. */
  usual: string | null;
  today: string;
  /** Who has signed it in the app, everyone, or not all of them yet: they sign what it says. */
  signing: 'signed' | 'sent' | null;
};

const owedText = (cents: number) => (cents < 0 ? `${usd(-cents)} credit` : usd(cents));

/** Everything a lease says about time and money, to be changed while it runs. */
export function EditTerms(props: TermsProps) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" size="sm" onClick={() => setOpen(true)}>
        Edit terms
      </Button>
      {open && <TermsDialog {...props} close={() => setOpen(false)} />}
    </>
  );
}

function TermsDialog({
  leaseId,
  values,
  days,
  usual,
  today,
  signing,
  close,
}: TermsProps & { close: () => void }) {
  const id = useId();
  const router = useRouter();
  const toast = useToast();
  const [terms, setTerms] = useState(values);
  const [goesOn, setGoesOn] = useState(values.term !== 'FIXED');
  const [from, setFrom] = useState(usual ?? FROM_START);
  const [signatures, setSignatures] = useState('');
  // It is saved once somebody has seen what it does to the money that is owed.
  const [question, setQuestion] = useState<Owed | null>(null);
  const asked = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (question) asked.current?.focus();
  }, [question]);
  const { form, problems, message, pending, save } = useEntry<FieldProblems>({
    noun: 'lease',
    id: null,
    onSave: async (_, data) => {
      const answer = await changeTermsAction(leaseId, data);
      if (!('owed' in answer)) return answer;
      setQuestion(answer);
      return { problems: {} };
    },
    onSaved: () => {
      toast.success('Terms saved');
      close();
      router.refresh();
    },
  });

  const set = (change: Partial<TermValues>) => {
    setQuestion(null);
    setTerms({ ...terms, ...change });
  };
  const field = (name: TermName) => ({
    name,
    value: terms[name],
    onChange: ({ target }: ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
      set({ [name]: target.value }),
  });
  const amount = (name: TermName, placeholder = 'None') => (
    <Input {...field(name)} inputMode="decimal" autoComplete="off" placeholder={placeholder} />
  );
  const tick = (name: 'prorateFirstMonth' | 'prorateLastMonth', label: string) => (
    <Check
      name={name}
      label={label}
      checked={terms[name] === 'yes'}
      onChange={({ target }) => set({ [name]: target.checked ? 'yes' : 'no' })}
    />
  );

  const monthly = terms.term === 'MONTHLY';
  const [starts, ends] = [terms.startDate, terms.endDate].map(parseLeaseDate);
  const dueDay = Number(terms.rentDueDay);
  // Where a lease begins or ends with a month of rent, there is nothing to be prorated.
  const inPart = {
    prorateFirstMonth: Boolean(starts && starts.getUTCDate() !== dueDay),
    prorateLastMonth: Boolean(
      !monthly && !goesOn && starts && ends && endsMidMonth(starts, ends, dueDay),
    ),
  };
  const changed = changedTerms(values, terms).filter(
    (name) => !Object.hasOwn(inPart, name) || inPart[name as keyof typeof inPart],
  );
  const isRent = changed.some((name) => RENT.includes(name));
  // Rent for later leaves what people signed as it is.
  const isNow =
    changed.some((name) => !RENT.includes(name)) ||
    (isRent && (from === FROM_START || from <= today));
  const mustSay = signing === 'signed' && (isNow || Boolean(problems.signatures));
  const submit = () => {
    if (!changed.length) return close();
    const data = new FormData();
    for (const name of changed) data.set(name, terms[name]);
    if (isRent) data.set('from', from);
    if (mustSay) data.set('signatures', signatures);
    if (question) data.set('confirmed', 'yes');
    save(data);
  };
  const wrong = `${id}-signatures`;
  return (
    <Dialog
      open
      onClose={() => pending || close()}
      title="Edit terms"
      footer={
        <>
          <Button type="button" disabled={pending} onClick={close}>
            Cancel
          </Button>
          <Button
            type="submit"
            form={id}
            variant="primary"
            disabled={pending}
            aria-busy={pending || undefined}
          >
            {pending ? 'Saving…' : question ? 'Confirm' : 'Save'}
          </Button>
        </>
      }
    >
      <form
        ref={form}
        id={id}
        className="form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        {message && <Alert tone="error">{message}</Alert>}
        <div className={look.two}>
          <Field label="Starts" error={problems.startDate}>
            <Input {...field('startDate')} type="date" required />
          </Field>
          {!monthly && (
            <Field label="Ends" error={problems.endDate}>
              <Input
                {...field('endDate')}
                type="date"
                min={terms.startDate || undefined}
                required
              />
            </Field>
          )}
        </div>
        <div className={styles.ticks}>
          <Check
            label="Month to month"
            checked={monthly}
            onChange={({ target }) =>
              set({
                term: target.checked ? 'MONTHLY' : goesOn ? 'FIXED_THEN_MONTHLY' : 'FIXED',
              })
            }
          />
          {!monthly && (
            <Check
              label="Continues after the end date"
              checked={goesOn}
              onChange={({ target }) => {
                setGoesOn(target.checked);
                set({ term: target.checked ? 'FIXED_THEN_MONTHLY' : 'FIXED' });
              }}
            />
          )}
        </div>
        <div className={look.two}>
          <Field label="Each month" error={problems.monthlyRent}>
            {amount('monthlyRent', '0.00')}
          </Field>
          <Field label="Due on the" error={problems.rentDueDay}>
            <Select {...field('rentDueDay')}>
              {DUE_DAYS.map((day) => (
                <option key={day} value={day}>
                  {ordinal(day)}
                </option>
              ))}
            </Select>
          </Field>
          {isRent && (
            <Field label="Counts from" error={problems.from} className={styles.whole}>
              <Select
                name="from"
                value={from}
                onChange={({ target }) => {
                  setQuestion(null);
                  setFrom(target.value);
                }}
              >
                <option value={FROM_START}>The start</option>
                {days.map((day) => (
                  <option key={day} value={day}>
                    {shortDay(day, today)}
                  </option>
                ))}
              </Select>
            </Field>
          )}
        </div>
        {(inPart.prorateFirstMonth || inPart.prorateLastMonth) && (
          <div className={styles.ticks}>
            {inPart.prorateFirstMonth && tick('prorateFirstMonth', 'Prorate first month')}
            {inPart.prorateLastMonth && tick('prorateLastMonth', 'Prorate last month')}
          </div>
        )}
        <div className={look.two}>
          <Field label="Late after" error={problems.graceDays}>
            <Select {...field('graceDays')}>
              {graceChoices(Number(values.graceDays)).map((days) => (
                <option key={days} value={days}>
                  {graceText(days)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Late fee" error={problems.lateFee}>
            {amount('lateFee')}
          </Field>
          <Field label="Deposit" error={problems.deposit}>
            {amount('deposit')}
          </Field>
          <Field label="Pet deposit" error={problems.petDeposit}>
            {amount('petDeposit')}
          </Field>
          <Field label="Move-in fee" error={problems.moveInFee}>
            {amount('moveInFee')}
          </Field>
          <Field label="Other occupants" error={problems.occupants}>
            <Input {...field('occupants')} autoComplete="off" placeholder="None" />
          </Field>
        </div>
        {mustSay && (
          <fieldset
            className={cx(look.set, styles.asked)}
            role="radiogroup"
            aria-required="true"
            aria-invalid={problems.signatures ? true : undefined}
            aria-describedby={problems.signatures ? wrong : undefined}
            tabIndex={-1}
          >
            <legend className="field-label">Signatures</legend>
            <div className={cx(look.seg, look.wide)}>
              {(
                [
                  ['keep', 'Agreed in writing'],
                  ['again', 'Sign again'],
                ] as const
              ).map(([value, label]) => (
                <label key={value}>
                  <input
                    type="radio"
                    name="signatures"
                    value={value}
                    checked={signatures === value}
                    onChange={() => {
                      setQuestion(null);
                      setSignatures(value);
                    }}
                  />
                  {label}
                </label>
              ))}
            </div>
            {problems.signatures && !signatures && (
              <span className={cx('field-error', styles.wrong)} id={wrong} role="alert">
                {problems.signatures}
              </span>
            )}
          </fieldset>
        )}
        {signing === 'sent' && isNow && (
          <p className={cx(look.mute, look.small)}>It has to be sent again to be signed.</p>
        )}
        {question && (
          <div ref={asked} className={styles.asked} tabIndex={-1}>
            <Alert tone="warning">
              {question.owed
                ? `Owed today: ${owedText(question.owed.before)} → ${owedText(question.owed.after)}`
                : 'This changes rent that was charged already.'}
            </Alert>
          </div>
        )}
      </form>
    </Dialog>
  );
}

/** Takes back another rent or due day before it begins. */
export function RemoveRentChange({
  leaseId,
  day,
  says,
}: {
  leaseId: string;
  day: string;
  /** The change in words: "From May 1, 2027: $1,700". */
  says: string;
}) {
  return (
    <Ask
      label="Remove"
      name={`Remove: ${says}`}
      title="Remove this change?"
      description={<strong>{says}</strong>}
      run={() => removeRentChangeAction(leaseId, day)}
      done="Change removed"
      variant="text"
    />
  );
}
