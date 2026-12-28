'use client';

import { useEffect, useId, useRef, useState, useTransition } from 'react';
import { saveRepairAction } from '@/app/(manager)/properties/home-actions';
import type { OpenRepair, Person } from '@/lib/homes/types';
import { localToday } from '@/lib/local-day';
import { repairHref } from '@/lib/maintenance/navigation';
import { stageOfRepair, type RepairProblems, type RepairStage } from '@/lib/maintenance/stages';
import type { Where } from '@/lib/maintenance/where';
import look from '../look/look.module.css';
import { Alert, Field, Input, Select, useToast } from '../ui';
import { cx } from '../ui/cx';
import styles from './homes.module.css';

const STAGE_NAMES: Record<RepairStage, string> = {
  URGENT: 'Urgent',
  TODO: 'To do',
  BOOKED: 'Booked',
  DONE: 'Done',
};

/** A repair that was heard of or done outside the app, or one that goes a step further. */
export function RepairForm({
  at,
  people,
  repair,
  stage: first,
  vendors,
  back,
  done,
  cancel,
}: {
  /** Where a new one is. */
  at: Where;
  /** Who lives there, and can have told of it. */
  people: Person[];
  repair?: OpenRepair;
  /** How far it is going to be, when that is known already. */
  stage?: RepairStage;
  vendors: string[];
  /** Where its full page leads back to. */
  back: string;
  done: () => void;
  cancel: () => void;
}) {
  const toast = useToast();
  const names = useId();
  const form = useRef<HTMLFormElement>(null);
  const [today] = useState(() => localToday());
  const [stage, setStage] = useState<RepairStage>(
    () => first ?? (repair ? stageOfRepair(repair) : 'TODO'),
  );
  const [problems, setProblems] = useState<RepairProblems>({});
  const [message, setMessage] = useState('');
  const [pending, start] = useTransition();
  const busy = useRef(false);
  useEffect(() => {
    form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [problems]);
  const booked = stage === 'BOOKED';
  const over = stage === 'DONE';
  const save = (data: FormData) =>
    start(async () => {
      if (busy.current) return;
      busy.current = true;
      setMessage('');
      try {
        const saved = await saveRepairAction(repair ? { requestId: repair.id } : at, data);
        if ('problems' in saved) {
          setProblems(saved.problems);
          setMessage(saved.message ?? '');
          return;
        }
        toast.success(repair ? 'Repair saved' : 'Repair recorded', {
          label: 'View',
          href: repairHref(saved.requestId, back),
        });
        done();
      } catch {
        setMessage('The repair could not be saved. Try again.');
      } finally {
        busy.current = false;
      }
    });
  return (
    <form
      ref={form}
      className={look.form}
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        save(new FormData(event.currentTarget));
      }}
    >
      {message && <Alert tone="error">{message}</Alert>}
      <Field label="What" error={problems.title}>
        <Input
          name="title"
          autoComplete="off"
          maxLength={160}
          defaultValue={repair?.title}
          required
        />
      </Field>
      <div className={cx(look.seg, look.wide)} role="radiogroup" aria-label="How far it is">
        {(Object.keys(STAGE_NAMES) as RepairStage[]).map((name) => (
          <label key={name}>
            <input
              type="radio"
              name="stage"
              value={name}
              checked={stage === name}
              onChange={() => setStage(name)}
            />
            {STAGE_NAMES[name]}
          </label>
        ))}
      </div>
      {booked || over || !repair ? (
        <div className={look.two}>
          <Field label={booked ? 'Booked for' : over ? 'Done on' : 'Reported'} error={problems.day}>
            {/* A visit is on another day than what has happened already. */}
            <Input
              key={booked ? 'ahead' : 'past'}
              name="day"
              type="date"
              min={booked ? today : undefined}
              max={booked ? undefined : today}
              defaultValue={booked ? (repair?.bookedFor ?? '') : today}
              required
            />
          </Field>
          {over && (
            <Field label="Cost" error={problems.cost}>
              <Input name="cost" inputMode="decimal" autoComplete="off" placeholder="0.00" />
            </Field>
          )}
          {!booked && !over && people.length > 0 && (
            <Field label="Reported by" error={problems.tenantId}>
              <Select name="tenantId" defaultValue="">
                <option value="">Manager</option>
                {people.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          {(booked || over) && (
            <Field label="Who" error={problems.vendor} className={over ? styles.whole : undefined}>
              <Input
                name="vendor"
                list={names}
                autoComplete="off"
                maxLength={80}
                defaultValue={repair?.vendor ?? ''}
              />
            </Field>
          )}
        </div>
      ) : (
        <input type="hidden" name="day" value={today} />
      )}
      <datalist id={names}>
        {vendors.map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>
      <div className={look.end}>
        {repair && (
          <a className={cx('btn btn-ghost', look.away)} href={repairHref(repair.id, back)}>
            Details
          </a>
        )}
        <button type="button" className="btn btn-secondary" onClick={cancel}>
          Cancel
        </button>
        <button type="submit" className="btn btn-primary" disabled={pending}>
          {pending ? 'Saving…' : 'Save repair'}
        </button>
      </div>
    </form>
  );
}
