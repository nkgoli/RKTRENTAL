'use client';

import { useEffect, useRef, useState } from 'react';
import { loadListingAction, saveListingAction } from '@/app/(manager)/leasing/actions';
import { usd } from '@/lib/homes/look';
import { parseMoney } from '@/lib/leases/core';
import { toCents } from '@/lib/ledger/core';
import { depositNote, MAX_PHOTOS, MAX_TEXT, PETS, type ListingField } from '@/lib/listings/core';
import { adWarnings } from '@/lib/listings/fair';
import type { ListingDraft } from '@/lib/listings/store';
import { MAX_FILE_BYTES } from '@/lib/storage/types';
import look from '../look/look.module.css';
import { Icon } from '../shell/Icons';
import { Alert, Check, Field, FormRow, Input, Select, Textarea } from '../ui';
import { SaveForm } from './forms';
import styles from './listing.module.css';

/** With these alone a phone turns its photos into one of them. */
const TYPES = ['image/jpeg', 'image/png'];

type Photo = ListingDraft['photos'][number];
type Props = {
  unit: string;
  /** Everybody can see it already. */
  open: boolean;
  /** The first day it is free, once its tenants leave. */
  free: string | null;
  today: string;
  /** The address of its page. */
  done: (href: string) => void;
  cancel: () => void;
};

/** What the page of a home says. It begins with what it said the last time. */
export function ListingForm({ unit, ...rest }: Props) {
  const [draft, setDraft] = useState<ListingDraft | null>();
  useEffect(() => {
    let left = false;
    const show = (loaded: ListingDraft | null) => {
      if (!left) setDraft(loaded);
    };
    loadListingAction(unit).then(show, () => show(null));
    return () => {
      left = true;
    };
  }, [unit]);
  const title = rest.open ? 'Edit listing' : 'New listing';
  if (draft) return <Filled unit={unit} draft={draft} title={title} {...rest} />;
  return (
    <div className={look.form} aria-busy={draft === undefined}>
      <h2>{title}</h2>
      {draft === undefined ? (
        <div className={styles.ahead}>
          {Array.from({ length: 4 }, (_, index) => (
            <span key={index} className={look.wait} />
          ))}
        </div>
      ) : (
        <Alert tone="error">The listing could not be loaded. Try again.</Alert>
      )}
      <div className={look.end}>
        <button type="button" className="btn btn-secondary" onClick={rest.cancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}

/** As somebody would type it: "1,850" */
const typed = (cents: number | null) => (cents === null ? '' : usd(cents).slice(1));
const centsOf = (value: string) => {
  const amount = parseMoney(value);
  return amount ? toCents(amount) : 0;
};

function Filled({
  unit,
  draft,
  title,
  open,
  free,
  today,
  done,
  cancel,
}: Props & { draft: ListingDraft; title: string }) {
  const [rent, setRent] = useState(draft.rentCents ? typed(draft.rentCents) : '');
  const [deposit, setDeposit] = useState(typed(draft.depositCents));
  const [text, setText] = useState(draft.text);
  const [loading, setLoading] = useState(false);
  // A day that has passed says no more than "now".
  const from = [draft.freeOn, free].find((day) => day && day > today) ?? '';
  const warnings = adWarnings(text);
  return (
    <SaveForm<ListingField, { saved: true; href: string }>
      noun="listing"
      title={title}
      verb={open ? 'Save' : 'Publish'}
      busy={loading}
      onSave={(data) => saveListingAction(unit, data)}
      onSaved={({ href }) => done(href)}
      cancel={cancel}
    >
      {(problems) => (
        <>
          <Photos
            unit={unit}
            photos={draft.photos}
            chosen={draft.chosen}
            problem={problems.photos}
            onLoading={setLoading}
          />
          <FormRow>
            <Field label="Rent" error={problems.rent}>
              <Input
                name="rent"
                inputMode="decimal"
                autoComplete="off"
                value={rent}
                onChange={({ target }) => setRent(target.value)}
                required
              />
            </Field>
            <Field
              label="Deposit"
              optional
              hint={depositNote(draft.depositCap, centsOf(rent), centsOf(deposit))}
              error={problems.deposit}
            >
              <Input
                name="deposit"
                inputMode="decimal"
                autoComplete="off"
                value={deposit}
                onChange={({ target }) => setDeposit(target.value)}
              />
            </Field>
          </FormRow>
          <FormRow>
            <Field label="Move-in fee" optional error={problems.moveInFee}>
              <Input
                name="moveInFee"
                inputMode="decimal"
                autoComplete="off"
                defaultValue={typed(draft.moveInFeeCents)}
              />
            </Field>
            <Field label="Free from" optional error={problems.freeOn}>
              <Input name="freeOn" type="date" defaultValue={from} />
            </Field>
          </FormRow>
          <FormRow>
            <Field label="Pets" optional error={problems.pets}>
              <Select name="pets" defaultValue={draft.pets ?? ''}>
                <option value="">Not said</option>
                {Object.entries(PETS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Phone" optional error={problems.phone}>
              <Input
                name="phone"
                type="tel"
                autoComplete="off"
                maxLength={40}
                defaultValue={draft.phone}
              />
            </Field>
          </FormRow>
          <Field
            label="Description"
            optional
            hint={warnings.join(' ')}
            error={problems.text}
            className={warnings.length ? styles.warned : undefined}
          >
            <Textarea
              name="text"
              rows={6}
              maxLength={MAX_TEXT}
              value={text}
              onChange={({ target }) => setText(target.value)}
            />
          </Field>
          <Check name="showsAddress" label="Show the address" defaultChecked={draft.showsAddress} />
        </>
      )}
    </SaveForm>
  );
}

/** Uploads one, and says what kept it out. */
async function upload(unit: string, file: File): Promise<Photo | { problem: string }> {
  if (!TYPES.includes(file.type)) return { problem: 'Choose photos as JPG or PNG.' };
  if (file.size > MAX_FILE_BYTES) return { problem: 'A photo can have up to 25 MB.' };
  const body = new FormData();
  body.set('file', file);
  body.set('targetType', 'unit');
  body.set('targetId', unit);
  body.set('kind', 'PHOTO');
  const failed = `${file.name} could not be added. Try again.`;
  try {
    const answer = await fetch('/api/files', { method: 'POST', body });
    const said = (await answer.json()) as { file?: Photo; error?: string };
    if (said.file) return { id: said.file.id, name: said.file.name };
    return { problem: (answer.status < 500 && said.error) || failed };
  } catch {
    return { problem: failed };
  }
}

/** The photos of the home: those that are picked stand in the listing in the order of the picks. */
function Photos({
  unit,
  photos: given,
  chosen: before,
  problem,
  onLoading,
}: {
  unit: string;
  photos: Photo[];
  chosen: string[];
  problem?: string;
  onLoading: (loading: boolean) => void;
}) {
  const [photos, setPhotos] = useState(given);
  const [chosen, setChosen] = useState(before);
  /** How many are on their way. */
  const [coming, setComing] = useState(0);
  const [trouble, setTrouble] = useState('');
  const field = useRef<HTMLInputElement>(null);
  const said = trouble || problem;

  const add = async (files: File[]) => {
    setTrouble('');
    setComing(files.length);
    onLoading(true);
    for (const file of files) {
      const added = await upload(unit, file);
      if ('problem' in added) setTrouble(added.problem);
      else {
        setPhotos((others) => [...others, added]);
        setChosen((others) => (others.length < MAX_PHOTOS ? [...others, added.id] : others));
      }
      setComing((count) => count - 1);
    }
    onLoading(false);
  };
  const toggle = (id: string) => {
    setTrouble('');
    if (chosen.includes(id)) setChosen(chosen.filter((other) => other !== id));
    else if (chosen.length < MAX_PHOTOS) setChosen([...chosen, id]);
    else setTrouble(`Choose up to ${MAX_PHOTOS} photos.`);
  };
  const left = photos.filter(({ id }) => !chosen.includes(id));

  return (
    <fieldset className={look.set}>
      <legend className="sr-only">Photos</legend>
      <div className={look.head}>
        <span className="field-label" aria-hidden="true">
          Photos
        </span>
        {left.length > 1 && chosen.length < MAX_PHOTOS && (
          <button
            type="button"
            className={look.text}
            onClick={() => setChosen([...chosen, ...left.map(({ id }) => id)].slice(0, MAX_PHOTOS))}
          >
            Choose all
          </button>
        )}
      </div>
      <div className={styles.photos}>
        {photos.map(({ id, name }) => {
          const place = chosen.indexOf(id) + 1;
          return (
            <button
              key={id}
              type="button"
              className={styles.photo}
              aria-pressed={place > 0}
              aria-label={place ? `${name}, number ${place}` : name}
              onClick={() => toggle(id)}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/api/files/${id}/preview?small`} alt="" loading="lazy" />
              {place > 0 && <b>{place}</b>}
            </button>
          );
        })}
        {Array.from({ length: coming }, (_, index) => (
          <span key={index} className={look.wait} />
        ))}
        <label className={styles.add}>
          <Icon name="camera" size={22} />
          <span className="sr-only">Add photos</span>
          <input
            ref={field}
            type="file"
            accept={TYPES.join(',')}
            multiple
            disabled={coming > 0}
            onChange={({ target }) => {
              const files = Array.from(target.files ?? []);
              // So that the same file can be chosen again.
              target.value = '';
              if (files.length) void add(files);
            }}
          />
        </label>
      </div>
      <input type="hidden" name="photos" value={chosen.join(',')} />
      {said && (
        <span className="field-error" role="alert">
          {said}
        </span>
      )}
    </fieldset>
  );
}
