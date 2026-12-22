'use client';

import { useEffect, useState } from 'react';
import type { VersionSummary } from '@/lib/lease-create/template-service';
import type { TemplateContent } from '@/lib/lease-create/templates';
import { templateVersionAction, templateVersionsAction } from '../actions';
import ws from '@/components/lease-document/workspace.module.css';
import styles from './template-editor.module.css';

const when = (iso: string) =>
  new Date(iso).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

export type VersionState = {
  list: VersionSummary[] | null;
  selected: number | null;
  content: TemplateContent | null;
  error: string;
  select: (version: number) => void;
};

/** Loads the list when history opens and one version's wording when it is picked. */
export function useVersions(id: string, open: boolean, current: number): VersionState {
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
      () => !stale && setError('The history could not be loaded.'),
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

export function VersionList({ versions, current }: { versions: VersionState; current: number }) {
  const { list, selected, select } = versions;
  return (
    <div className={ws.panelInner}>
      <section className={ws.group}>
        <h2 className={ws.panelTitle}>Versions</h2>
        {list && !list.length && <p className={ws.panelEmpty}>Nothing published yet</p>}
        {!list && !versions.error && <p className={ws.panelEmpty}>Loading…</p>}
        <ol className={styles.versionList}>
          {list?.map((entry) => (
            <li key={entry.version}>
              <button
                type="button"
                aria-current={entry.version === selected || undefined}
                onClick={() => select(entry.version)}
              >
                <strong>
                  Version {entry.version}
                  {entry.version === current && <span className="badge success">Current</span>}
                </strong>
                <span>{when(entry.publishedAt)}</span>
                {entry.publishedBy && <span>{entry.publishedBy}</span>}
              </button>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
