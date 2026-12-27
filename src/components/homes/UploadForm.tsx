'use client';

import { useEffect, useId, useState, type ReactNode } from 'react';
import { loadPapersAction, signedOnPaperAction } from '@/app/(manager)/leases/paper-actions';
import { fullDay } from '@/lib/homes/look';
import type { Home } from '@/lib/homes/types';
import { listText } from '@/lib/lease-create/format';
import type { HomePapers, OpenLease } from '@/lib/leases/paper';
import { localToday } from '@/lib/local-day';
import look from '../look/look.module.css';
import { useEntry } from '../look/useEntry';
import { Alert, Field, Input, useToast } from '../ui';
import { cx } from '../ui/cx';
import { LeaseFiles, sendFiles, type LeaseFile } from '../upload/LeaseFiles';
import styles from './homes.module.css';
import { PastForm } from './PastForm';
import { TenantsForm } from './TenantsForm';
import type { Upload } from './upload';

type Which = 'current' | 'next' | 'past';

/** What still lacks its papers, or else the one that comes next. */
const firstOf = ({ current }: HomePapers): Which =>
  current && !(current.signed && current.files.length) ? 'current' : 'next';

/** A lease that was signed outside the app: the one that runs, the next one, or one that is over. */
export function UploadForm({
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
  const id = useId();
  const [papers, setPapers] = useState<HomePapers | null>(null);
  const [failed, setFailed] = useState(false);
  const [which, setWhich] = useState<Which>('next');
  /** Not the one that was written here, but another. */
  const [another, setAnother] = useState(false);
  // They stay when it turns out to be another lease than the one that was open.
  const [files, choose] = useState<LeaseFile[]>([]);
  useEffect(() => {
    let shown = true;
    loadPapersAction(home.id)
      .then((loaded) => {
        if (!shown) return;
        setPapers(loaded);
        setWhich(firstOf(loaded));
      })
      .catch(() => shown && setFailed(true));
    return () => {
      shown = false;
    };
  }, [home.id]);

  if (failed)
    return (
      <div className={look.form}>
        <Alert tone="error">The leases could not be loaded. Try again.</Alert>
        <div className={look.end}>
          <button type="button" className="btn btn-secondary" onClick={cancel}>
            Cancel
          </button>
        </div>
      </div>
    );
  if (!papers)
    return (
      <div className={look.form} aria-busy="true">
        {[44, 72, 132].map((height) => (
          <div key={height} className={look.wait} style={{ height }} />
        ))}
      </div>
    );
  const { current, next, draft, terms } = papers;
  const names: [Which, string][] = [
    ['next', current || next ? 'Next' : 'New'],
    ['past', 'Past'],
  ];
  if (current) names.unshift(['current', 'Current']);
  const head = (
    <div className={cx(look.seg, look.wide)} role="radiogroup" aria-label="Which lease">
      {names.map(([value, label]) => (
        <label key={value}>
          <input
            type="radio"
            name={id}
            checked={which === value}
            onChange={() => setWhich(value)}
          />
          {label}
        </label>
      ))}
    </div>
  );
  const upload: Upload = { head, files, choose, known: current?.tenants ?? [], terms };
  if (which === 'past')
    return <PastForm home={home.id} upload={upload} done={done} cancel={cancel} />;
  const written = which === 'next' && !next && !another ? draft : null;
  const there = which === 'current' ? current : (next ?? written);
  if (there)
    return (
      <PapersForm
        key={there.id}
        lease={there}
        upload={upload}
        draft={there === written}
        done={done}
        cancel={cancel}
      >
        {there === written && (
          <button
            type="button"
            className={cx(look.text, styles.another)}
            onClick={() => setAnother(true)}
          >
            Another lease
          </button>
        )}
      </PapersForm>
    );
  return <TenantsForm home={home} email={email} upload={upload} done={done} cancel={cancel} />;
}

/** The papers of a lease that the app has already. */
function PapersForm({
  lease,
  upload: { head, files, choose },
  draft,
  done,
  cancel,
  children,
}: {
  lease: OpenLease;
  upload: Upload;
  /** It is still being written, and starts with this. */
  draft: boolean;
  done: () => void;
  cancel: () => void;
  children?: ReactNode;
}) {
  const toast = useToast();
  const [today] = useState(() => localToday());
  const { form, problems, message, pending, save } = useEntry<
    Partial<Record<string, string>>,
    { saved: true; files: LeaseFile[] }
  >({
    noun: 'lease',
    id: null,
    onSave: async (_, data) => {
      if (!files.length && !data.get('signedOn'))
        return { problems: { files: lease.signed ? 'Choose a file.' : 'Choose a file or a day.' } };
      if (!lease.signed) {
        const saved = await signedOnPaperAction(lease.id, data);
        if ('problems' in saved) return saved;
      }
      return { saved: true, files: (await sendFiles(lease.id, files)).files };
    },
    onSaved: (_, saved) => {
      // What went up stays there. The rest can be tried again.
      if (saved.files.some(({ sent }) => !sent)) return choose(saved.files);
      toast.success('Lease saved', { label: 'View', href: `/leases/${lease.id}` });
      done();
    },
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
      {head}
      {message && <Alert tone="error">{message}</Alert>}
      <div>
        <div className={look.head}>
          <h2>{listText(lease.tenants.map(({ name }) => name)) || 'No tenants'}</h2>
          <a
            className={look.text}
            href={draft ? `/leases/new?draft=${lease.id}` : `/leases/${lease.id}`}
          >
            Open
          </a>
        </div>
        <p className={cx(look.mute, look.small, styles.span)}>
          {[
            draft && 'Draft',
            lease.to
              ? `${fullDay(lease.from)} – ${fullDay(lease.to)}`
              : `Since ${fullDay(lease.from)}`,
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
        {lease.files.length > 0 && (
          <div className={look.files}>
            {lease.files.map(({ id, name }) => (
              <a key={id} className={look.text} href={`/api/files/${id}/preview`} target="_blank">
                {name}
              </a>
            ))}
          </div>
        )}
      </div>
      <LeaseFiles files={files} choose={choose} error={problems.files} />
      {!lease.signed && (
        <Field label="Signed on" optional error={problems.signedOn}>
          <Input name="signedOn" type="date" max={today} />
        </Field>
      )}
      {children}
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
