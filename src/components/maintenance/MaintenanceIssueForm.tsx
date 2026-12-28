'use client';
import { startTransition, useActionState, useEffect, useRef, useState } from 'react';
import type { RepairAnswer } from '@/app/(manager)/maintenance/answers';
import { useToday } from '@/components/look/day';
import { Field, Input, Select, Textarea } from '@/components/ui/Forms';
import { useEarly } from '@/components/ui/early';
import { useToast } from '@/components/ui/Toast';
import { priorityLabels } from '@/lib/maintenance/editor';
import type { RepairPart } from '@/lib/maintenance/error';
import { returnText } from '@/lib/maintenance/navigation';
import type { RepairBuilding } from '@/lib/maintenance/where';
import {
  LocationField,
  ReporterField,
  VendorContact,
  VendorField,
  reporterAmong,
  reporters,
  type RepairVendor,
} from './RepairFields';
import styles from './issue-form.module.css';

type Result = RepairAnswer & { requestId?: string; requestHref?: string };

const PHOTO_PATTERN = /\.(jpe?g|png|hei[cf])$/i;
const MAX_PHOTO_BYTES = 25 * 1024 * 1024;

export function MaintenanceIssueForm({
  buildings,
  vendors,
  startsAt,
  reportedBy = '',
  returnTo,
}: {
  /** Where it can be, and who lives there. */
  buildings: RepairBuilding[];
  vendors: RepairVendor[];
  /** The home or building it was opened for, or nothing yet. */
  startsAt: string;
  /** The tenant it was opened for. */
  reportedBy?: string;
  returnTo: string;
}) {
  const toast = useToast();
  const [result, submit, pending] = useActionState(
    async (_: Result, data: FormData): Promise<Result> => {
      data.set('returnTo', returnTo);
      try {
        const response = await fetch('/maintenance/form', { method: 'POST', body: data });
        if (!response.ok) throw new Error('Save failed');
        return await response.json();
      } catch {
        return { error: 'The repair could not be saved. Your changes are still here. Try again.' };
      }
    },
    {},
  );
  const feedback = useRef<HTMLParagraphElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const photoInput = useRef<HTMLInputElement>(null);
  const [place, setPlace] = useState(startsAt);
  const [tenantId, setTenantId] = useState(reportedBy);
  const [vendor, setVendor] = useState('');
  const [photo, setPhoto] = useState<File | null>(null);
  const [photoError, setPhotoError] = useState('');
  // The server cannot know which day it is for whoever fills this in.
  const today = useToday('');
  const [reportedOn, setReportedOn] = useState<string | null>(null);
  const among = reporters(buildings, place);
  useEarly(form, (early) => {
    const text = (name: string) => String(early.get(name) ?? '');
    setPlace(text('place'));
    // Whom it was opened for is only among the choices once it is known where it is.
    if (text('place')) setTenantId(text('tenantId'));
    setReportedOn(text('reportedOn') || null);
    setVendor(text('vendor'));
  });
  useEffect(() => {
    if (result.field) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
    else if (result.error || result.message) feedback.current?.focus();
    if (result.message) toast.success(result.message);
  }, [result, toast]);
  const problem = (field: RepairPart) => (result.field === field ? result.error : undefined);
  return (
    <form
      ref={form}
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        startTransition(() => submit(data));
      }}
      aria-label="New repair"
      aria-busy={pending}
      className={`card ${styles.form}`}
    >
      <h2 className={styles.title}>Details</h2>
      {result.error && !result.field && (
        <p ref={feedback} tabIndex={-1} role="alert" className={styles.error}>
          {result.error}
        </p>
      )}
      {result.message && (
        <p ref={feedback} tabIndex={-1} role="status" className={styles.success}>
          {result.message} <a href={result.requestHref ?? returnTo}>{returnText(returnTo)}</a>
        </p>
      )}
      {!result.requestId && (
        <fieldset disabled={pending} className={styles.fields}>
          <LocationField
            buildings={buildings}
            value={place}
            choose={setPlace}
            problem={problem('place')}
          />
          <div className={styles.pair}>
            <ReporterField
              among={among}
              value={reporterAmong(among, tenantId)}
              choose={setTenantId}
              problem={problem('tenantId')}
            />
            <Field label="Date reported" error={problem('reportedOn')}>
              <Input
                type="date"
                name="reportedOn"
                required
                max={today || undefined}
                value={reportedOn ?? today}
                onChange={(event) => setReportedOn(event.target.value)}
              />
            </Field>
          </div>
          <Field label="Title" error={problem('title')}>
            <Input name="title" required maxLength={160} placeholder="e.g. Kitchen sink leak" />
          </Field>
          <Field label="Description" error={problem('description')}>
            <Textarea name="description" maxLength={3000} rows={5} />
          </Field>
          <div className={styles.pair}>
            <Field label="Priority" error={problem('priority')}>
              <Select name="priority" defaultValue="NORMAL">
                {Object.entries(priorityLabels).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </Select>
            </Field>
            <VendorField
              vendors={vendors}
              value={vendor}
              choose={setVendor}
              problem={problem('vendor')}
            />
          </div>
          <VendorContact vendors={vendors} name={vendor} />
          <div className={styles.photoRow}>
            <span className={styles.photoSummary}>
              <PhotoGlyph />
              <span>
                Photos · {photo ? photo.name : 'none added'}
                {photoError && (
                  <span role="alert" className={styles.photoError}>
                    {photoError}
                  </span>
                )}
              </span>
            </span>
            <span className={styles.photoActions}>
              {photo && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => {
                    setPhoto(null);
                    if (photoInput.current) photoInput.current.value = '';
                  }}
                >
                  Remove
                </button>
              )}
              <label className={`btn btn-secondary btn-sm ${styles.filePicker}`}>
                {photo ? 'Change photo' : 'Add photos'}
                <input
                  ref={photoInput}
                  type="file"
                  name="photo"
                  accept=".jpg,.jpeg,.png,.heic,.heif"
                  aria-label="Repair photo"
                  onChange={(event) => {
                    const selected = event.target.files?.[0] ?? null;
                    setPhotoError('');
                    if (
                      selected &&
                      (selected.size > MAX_PHOTO_BYTES || !PHOTO_PATTERN.test(selected.name))
                    ) {
                      setPhotoError('Choose a JPG, PNG or HEIC photo up to 25 MB.');
                      event.target.value = '';
                      setPhoto(null);
                      return;
                    }
                    setPhoto(selected);
                  }}
                />
              </label>
            </span>
          </div>
          <div className={styles.actions}>
            <a className="btn btn-secondary" href={returnTo}>
              Cancel
            </a>
            <button type="submit" className="btn btn-primary" disabled={pending}>
              {pending ? 'Saving…' : 'Save repair'}
            </button>
          </div>
        </fieldset>
      )}
    </form>
  );
}

function PhotoGlyph() {
  return (
    <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true" focusable="false">
      <rect x="2.5" y="4" width="15" height="12" rx="2" fill="none" stroke="currentColor" />
      <circle cx="7.5" cy="8.5" r="1.5" fill="none" stroke="currentColor" />
      <path d="m3 14 4.5-4 3.5 3 2.5-2 4 3.5" fill="none" stroke="currentColor" />
    </svg>
  );
}
