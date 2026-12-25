'use client';

import { useEffect, useState } from 'react';
import {
  templateVersionAction,
  templateVersionsAction,
} from '@/app/(manager)/leases/templates/actions';
import styles from '@/components/lease-editor/editor.module.css';
import look from '@/components/look/look.module.css';
import type { VersionSummary } from '@/lib/lease-create/template-service';
import type { TemplateContent } from '@/lib/lease-create/templates';
import own from './template.module.css';

const when = (iso: string) =>
  new Date(iso).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

export type Versions = {
  list: VersionSummary[] | null;
  selected: number | null;
  content: TemplateContent | null;
  error: string;
  select: (version: number) => void;
};

/** Loads the list when it opens and one version's wording when it is picked. */
export function useVersions(id: string, open: boolean, current: number): Versions {
  const [list, setList] = useState<VersionSummary[] | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [loaded, setLoaded] = useState<Record<number, TemplateContent>>({});
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    let stale = false;
    void templateVersionsAction(id).then(
      (result) => {
        if (stale) return;
        if ('error' in result) return setError(result.error);
        setError('');
        setList(result.versions);
        setSelected((value) => value ?? result.versions[0]?.version ?? null);
      },
      () => !stale && setError('The versions could not be loaded.'),
    );
    return () => {
      stale = true;
    };
  }, [id, open, current]);

  const wanted = open && selected !== null && !loaded[selected] ? selected : null;
  useEffect(() => {
    if (wanted === null) return;
    let stale = false;
    void templateVersionAction(id, wanted).then(
      (result) => {
        if (stale) return;
        if ('error' in result) return setError(result.error);
        setError('');
        setLoaded((value) => ({ ...value, [wanted]: result.content }));
      },
      () => !stale && setError('That version could not be loaded.'),
    );
    return () => {
      stale = true;
    };
  }, [id, wanted]);

  return {
    list,
    selected,
    content: selected === null ? null : (loaded[selected] ?? null),
    error,
    select: setSelected,
  };
}

export function VersionList({
  versions,
  current,
  onSelect,
}: {
  versions: Versions;
  current: number;
  onSelect: (version: number) => void;
}) {
  const { list, selected, error } = versions;
  return (
    <section className={styles.sec} aria-label="Versions">
      <h2>Versions</h2>
      {!list && !error && <p className={styles.quiet}>Loading…</p>}
      <ol className={own.versions}>
        {list?.map(({ version, publishedAt, publishedBy }) => (
          <li key={version}>
            <button
              type="button"
              aria-current={version === selected || undefined}
              onClick={() => onSelect(version)}
            >
              <span>
                <b>Version {version}</b>
                <small>{[when(publishedAt), publishedBy].filter(Boolean).join(' · ')}</small>
              </span>
              {version === current && <span className={look.mute}>Current</span>}
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}
