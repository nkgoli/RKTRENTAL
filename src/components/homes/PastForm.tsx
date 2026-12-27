'use client';

import { useState } from 'react';
import { addPastLeaseAction } from '@/app/(manager)/leases/paper-actions';
import look from '../look/look.module.css';
import { useEntry } from '../look/useEntry';
import { Alert, Field, Input } from '../ui';
import { LeaseFiles } from '../upload/LeaseFiles';
import styles from './homes.module.css';
import { People, usePeople } from './People';
import { useUploaded, type Upload } from './upload';

/** A lease that is over, for its files and for who lived here when. */
export function PastForm({
  home,
  upload,
  done,
  cancel,
}: {
  home: string;
  upload: Upload;
  done: () => void;
  cancel: () => void;
}) {
  const uploaded = useUploaded(done);
  const people = usePeople();
  const [days, setDays] = useState({ startDate: '', endDate: '', leftOn: null as string | null });
  const set = (change: Partial<typeof days>) => setDays({ ...days, ...change });
  const { form, problems, message, pending, save, forget } = useEntry({
    noun: 'lease',
    id: null,
    onSave: (_, data) => addPastLeaseAction(home, data),
    onSaved: (_, { leaseId }) => uploaded(leaseId, upload.files),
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
      {upload.head}
      {message && <Alert tone="error">{message}</Alert>}
      <LeaseFiles files={upload.files} choose={upload.choose} />
      <People known={upload.known} people={people} problems={problems} forget={forget} />
      <div className={`${look.two} ${styles.also}`}>
        <Field label="Starts" error={problems.startDate}>
          <Input
            name="startDate"
            type="date"
            value={days.startDate}
            onChange={(event) => set({ startDate: event.target.value })}
            required
          />
        </Field>
        <Field label="Ends" error={problems.endDate}>
          <Input
            name="endDate"
            type="date"
            min={days.startDate || undefined}
            value={days.endDate}
            onChange={(event) => set({ endDate: event.target.value })}
            required
          />
        </Field>
        {/* Whoever still lives here has not moved out. */}
        {!people.here.length && (
          <Field label="Moved out" error={problems.leftOn}>
            <Input
              name="leftOn"
              type="date"
              min={days.startDate || undefined}
              value={days.leftOn ?? days.endDate}
              onChange={(event) => set({ leftOn: event.target.value })}
            />
          </Field>
        )}
        <Field label="Each month" error={problems.monthlyRent}>
          <Input
            name="monthlyRent"
            inputMode="decimal"
            autoComplete="off"
            placeholder="0.00"
            required
          />
        </Field>
      </div>
      <div className={look.end}>
        <button type="button" className="btn btn-secondary" onClick={cancel}>
          Cancel
        </button>
        <button type="submit" className="btn btn-primary" disabled={pending}>
          {pending ? 'Saving…' : 'Save lease'}
        </button>
      </div>
    </form>
  );
}
