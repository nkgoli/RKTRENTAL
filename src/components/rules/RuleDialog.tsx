'use client';

import { useId, useState } from 'react';
import { localToday } from '@/lib/local-day';
import { newId } from '@/lib/new-id';
import {
  buildingPlace,
  EVERYWHERE,
  filesProblem,
  leasePlace,
  MOST_FILES,
  NOTICE_DAYS,
  TITLE_LENGTH,
  type Rule,
  type RulePlaces,
  type RuleProblems,
} from '@/lib/rules/core';
import { READY, type ReadyRule } from '@/lib/rules/ready';
import look from '../look/look.module.css';
import { useEntry } from '../look/useEntry';
import {
  Alert,
  Button,
  Check,
  Dialog,
  Field,
  FormRow,
  Input,
  Select,
  Textarea,
  useToast,
} from '../ui';
import { FileChooser, type ChosenFile } from '../upload/FileChooser';

type Answer = { saved: true } | { problems: RuleProblems; message?: string };

/** So much notice, counted from today. */
function soonest(): string {
  const day = new Date();
  day.setDate(day.getDate() + NOTICE_DAYS);
  return localToday(day);
}

/** Rules that need only be picked. */
export const ReadyRules = ({
  chosen,
  pick,
  disabled,
}: {
  chosen?: string;
  pick: (ready: ReadyRule) => void;
  disabled?: boolean;
}) => (
  <div className={look.chips} role="group" aria-label="Ready-made rules">
    {READY.map((ready) => (
      <button
        key={ready.name}
        type="button"
        className={look.chip}
        aria-pressed={ready.title === chosen}
        disabled={disabled}
        onClick={() => pick(ready)}
      >
        {ready.name}
      </button>
    ))}
  </div>
);

/** A house rule while it is written down or put right. Rendered only while it is open. */
export function RuleDialog({
  rule,
  start,
  place = EVERYWHERE,
  placeName,
  places,
  email,
  onClose,
  onSaved,
}: {
  /** Null for a new one. */
  rule: Rule | null;
  /** What a new one begins with. */
  start?: ReadyRule;
  /** Where it applies, unless another place is chosen. */
  place?: string;
  /** What that is called, for a place that can't be chosen any more. */
  placeName?: string;
  places: RulePlaces;
  /** Emails can go out. */
  email: boolean;
  onClose: () => void;
  onSaved: () => Promise<void> | void;
}) {
  const id = useId();
  const toast = useToast();
  // Sent twice, a new one is still one rule.
  const [key] = useState(newId);
  const [title, setTitle] = useState(rule?.title ?? start?.title ?? '');
  const [text, setText] = useState(rule?.text ?? start?.text ?? '');
  const [kept, keep] = useState(rule?.files ?? []);
  const [files, choose] = useState<ChosenFile[]>([]);
  const [notice] = useState(soonest);
  const [startsOn, setStartsOn] = useState(rule?.startsOn ?? notice);
  const picked = READY.find((ready) => ready.title === title && ready.text === text);
  const known =
    place === EVERYWHERE ||
    places.some(
      (building) =>
        buildingPlace(building.id) === place ||
        building.homes.some(({ leaseId }) => leasePlace(leaseId) === place),
    );

  const { form, problems, message, pending, save } = useEntry<RuleProblems>({
    noun: 'rule',
    id: rule?.id ?? null,
    onSave: async (ruleId, data) => {
      const wrong =
        kept.length + files.length > MOST_FILES
          ? `A rule can have up to ${MOST_FILES} files.`
          : filesProblem(files.map(({ file }) => file));
      if (wrong) return { problems: { files: wrong } };
      if (ruleId) data.set('id', ruleId);
      data.set('key', key);
      for (const file of kept) data.append('keep', file.id);
      for (const { file } of files) data.append('file', file);
      const answer = await fetch('/api/house-rules', { method: 'POST', body: data });
      return (await answer.json()) as Answer;
    },
    onSaved: async () => {
      await onSaved();
      toast.success(`Rule ${rule ? 'saved' : 'added'}`);
      onClose();
    },
  });
  const close = () => {
    if (!pending) onClose();
  };
  return (
    <Dialog
      open
      onClose={close}
      title={rule ? 'Edit rule' : 'Add rule'}
      footer={
        <>
          <Button onClick={close} disabled={pending}>
            Cancel
          </Button>
          <Button
            type="submit"
            form={id}
            variant="primary"
            disabled={pending}
            aria-busy={pending || undefined}
          >
            {pending ? 'Saving…' : rule ? 'Save' : 'Add rule'}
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
          save(new FormData(event.currentTarget));
        }}
      >
        {message && <Alert tone="error">{message}</Alert>}
        {!rule && (
          <ReadyRules
            chosen={picked?.title}
            // What somebody has written themselves stays.
            disabled={!picked && Boolean(title || text)}
            pick={(ready) => {
              setTitle(ready.title);
              setText(ready.text);
            }}
          />
        )}
        <Field label="Title" error={problems.title}>
          <Input
            name="title"
            value={title}
            maxLength={TITLE_LENGTH}
            autoComplete="off"
            data-autofocus=""
            onChange={(event) => setTitle(event.target.value)}
          />
        </Field>
        <Field label="Rule" error={problems.text}>
          <Textarea
            name="text"
            value={text}
            rows={4}
            onChange={(event) => setText(event.target.value)}
          />
        </Field>
        <FileChooser
          label="Add a file"
          slim
          files={files}
          choose={choose}
          kept={kept}
          drop={(gone) => keep(kept.filter((file) => file.id !== gone))}
          error={problems.files}
        />
        <FormRow columns={2}>
          <Field label="Applies to" error={problems.place}>
            <Select name="place" defaultValue={place}>
              {!known && <option value={place}>{placeName}</option>}
              <option value={EVERYWHERE}>All homes</option>
              {places.map((building) => (
                <optgroup key={building.id} label={building.name}>
                  <option value={buildingPlace(building.id)}>
                    {building.homes.length > 1 ? `All of ${building.name}` : building.name}
                  </option>
                  {building.homes.map(({ leaseId, name, people }) => (
                    <option key={leaseId} value={leasePlace(leaseId)}>
                      {name} · {people}
                    </option>
                  ))}
                </optgroup>
              ))}
            </Select>
          </Field>
          <Field
            label="From"
            error={problems.startsOn}
            hint={
              startsOn && startsOn < notice && startsOn !== rule?.startsOn
                ? `Some states ask for ${NOTICE_DAYS} days’ notice.`
                : undefined
            }
          >
            <Input
              name="startsOn"
              type="date"
              value={startsOn}
              onChange={(event) => setStartsOn(event.target.value)}
            />
          </Field>
        </FormRow>
        {email && places.some(({ homes }) => homes.length > 0) && (
          <Check name="tell" label="Email tenants" defaultChecked />
        )}
      </form>
    </Dialog>
  );
}
