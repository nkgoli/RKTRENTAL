'use client';

import { useState, type ReactNode } from 'react';
import { SaveDialog } from '@/app/(manager)/leases/SaveDialog';
import { AT_NAME, NOTE_LENGTH, type Entry, type Room } from '@/lib/condition/core';
import type { ConditionView } from '@/lib/condition/load';
import { fullDay } from '@/lib/homes/look';
import { localToday } from '@/lib/local-day';
import type { Answer } from '../look/act';
import look from '../look/look.module.css';
import { Question } from '../look/Question';
import { useEntry } from '../look/useEntry';
import { Check, Field, Input, Select, Textarea } from '../ui';
import {
  changeNoteAction,
  moveEntryAction,
  removeEntryAction,
  saveDayAction,
  signedOnPaperAction,
} from './actions';
import styles from './condition.module.css';

type Dialog = {
  close: () => void;
  /** It is saved, as it was typed. */
  done: (data: FormData) => Promise<void>;
};

/** One thing about a report. What is refused is said at its field. */
function Change({
  title,
  noun,
  verb,
  run,
  close,
  done,
  children,
}: Dialog & {
  title: string;
  noun: string;
  verb?: string;
  run: (data: FormData) => Promise<Answer>;
  children: (problem: string | undefined) => ReactNode;
}) {
  const { save, ...entry } = useEntry<{ field?: string }>({
    noun,
    id: null,
    onSave: async (_, data) => {
      const answer = await run(data);
      return 'message' in answer ? { problems: { field: answer.message } } : answer;
    },
    onSaved: done,
  });
  return (
    <SaveDialog title={title} size="sm" verb={verb} entry={entry} save={save} close={close}>
      {children(entry.problems.field)}
    </SaveDialog>
  );
}

export const EditNote = ({ entry, ...dialog }: Dialog & { entry: Entry }) => (
  <Change
    title="Edit note"
    noun="note"
    run={(data) => changeNoteAction(entry.id, String(data.get('text')))}
    {...dialog}
  >
    {(problem) => (
      <Field label="Note" error={problem}>
        <Textarea name="text" rows={5} maxLength={NOTE_LENGTH} defaultValue={entry.text ?? ''} />
      </Field>
    )}
  </Change>
);

/** Puts a photo or a note into another room. */
export const MoveEntry = ({
  entry,
  rooms,
  last,
  ...dialog
}: Dialog & {
  entry: Entry;
  /** Where it can go. */
  rooms: Pick<Room, 'id' | 'name'>[];
  /** Where the one before went: several often belong together. */
  last: string;
}) => {
  const noun = entry.photo ? 'photo' : 'note';
  return (
    <Change
      title={`Move ${noun}`}
      noun={noun}
      verb="Move"
      run={async (data) => {
        const room = String(data.get('room') ?? '');
        return room ? moveEntryAction(entry.id, room) : { message: 'Choose a room.' };
      }}
      {...dialog}
    >
      {(problem) => (
        <Field label="Room" error={problem}>
          <Select name="room" defaultValue={rooms.some(({ id }) => id === last) ? last : ''}>
            <option value="" disabled>
              Choose a room
            </option>
            {rooms.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </Select>
        </Field>
      )}
    </Change>
  );
};

/** The day they really moved in or out. Emptied, it is the lease's again. */
export const EditDay = ({
  view: { at, day, usual },
  reportId,
  ...dialog
}: Dialog & { view: ConditionView; reportId: string }) => (
  <Change
    title={`${AT_NAME[at]} date`}
    noun="date"
    run={(data) => saveDayAction(reportId, String(data.get('day')))}
    {...dialog}
  >
    {(problem) => (
      <Field
        label="Date"
        hint={usual && usual !== day ? `Lease: ${fullDay(usual)}` : undefined}
        error={problem}
      >
        <Input type="date" name="day" defaultValue={day ?? ''} />
      </Field>
    )}
  </Change>
);

const WHO = 'Choose who signed.';

/** The tenants signed it on paper: who, and on which day. */
export function SignedOnPaper({
  view: { tenants },
  report,
  ...dialog
}: Dialog & { view: ConditionView; report: { id: string; version: number } }) {
  const [today] = useState(() => localToday());
  const several = tenants.length > 1;
  return (
    <Change
      title="Signed on paper"
      noun="signature"
      run={async (data) => {
        const names = several ? data.getAll('who').map(String) : tenants;
        if (!names.length) return { message: WHO };
        return signedOnPaperAction(report.id, report.version, names, String(data.get('day')));
      }}
      {...dialog}
    >
      {(problem) => (
        <>
          {several && (
            <fieldset className={look.set}>
              <legend className="field-label">Signed by</legend>
              <div className={styles.ticks}>
                {tenants.map((name, index) => (
                  <Check key={index} name="who" value={name} label={name} defaultChecked />
                ))}
              </div>
              {problem === WHO && (
                <span className="field-error" role="alert">
                  {problem}
                </span>
              )}
            </fieldset>
          )}
          <Field label="Signed on" error={problem === WHO ? undefined : problem}>
            <Input type="date" name="day" defaultValue={today} />
          </Field>
        </>
      )}
    </Change>
  );
}

/** Takes a photo or a note away. */
export function RemoveEntry({
  entry,
  close,
  done,
}: {
  entry: Entry;
  close: () => void;
  done: () => Promise<void>;
}) {
  const noun = entry.photo ? 'photo' : 'note';
  return (
    <Question
      ending={{
        label: 'Remove',
        title: `Remove this ${noun}?`,
        confirm: 'Remove',
        pending: 'Removing…',
        done: '',
        failed: `The ${noun} could not be removed. Try again.`,
      }}
      run={async () => {
        const answer = await removeEntryAction(entry.id);
        return 'message' in answer ? answer : undefined;
      }}
      close={close}
      done={() => void done()}
    >
      This can’t be undone.
    </Question>
  );
}
