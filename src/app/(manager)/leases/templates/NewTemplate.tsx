'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { plateHue, StatePlate } from '@/components/art/StatePlate';
import { Button, cx, Dialog, useToast } from '@/components/ui';
import { Glyph } from '@/components/lease-builder/icons';
import { TemplateSheet } from '@/components/lease-document/TemplateSheet';
import { genericContent } from '@/lib/lease-create/generic-lease';
import { LAW_CHECKED, stateLease } from '@/lib/lease-create/state-leases';
import { contentOf } from '@/lib/lease-create/template-content';
import type {
  TemplateProperty,
  TemplateSource,
  TemplateSummary,
} from '@/lib/lease-create/template-service';
import type { TemplateContent } from '@/lib/lease-create/templates';
import { STATE_CODES, STATE_NAMES, stateCode, type StateCode } from '@/lib/lease-create/us-states';
import { createTemplateAction } from './actions';
import styles from './templates.module.css';

type Choice = {
  id: string;
  label: string;
  hint?: string;
  group: 'Suggested' | 'Your templates' | 'States';
  source: TemplateSource;
  state: StateCode | null;
  content: () => TemplateContent;
};

const count = (number: number) => `${number} ${number === 1 ? 'property' : 'properties'}`;

/** Pick a starting point and read it before creating anything. */
export function NewTemplate({
  open,
  start,
  onClose,
  templates,
  properties,
}: {
  open: boolean;
  /** The state that was asked for, if one was. */
  start: StateCode | null;
  onClose: () => void;
  templates: TemplateSummary[];
  properties: TemplateProperty[];
}) {
  const router = useRouter();
  const toast = useToast();
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState('');
  const [use, setUse] = useState(true);
  const [busy, setBusy] = useState(false);
  const paper = useRef<HTMLDivElement>(null);
  const [asked, setAsked] = useState<StateCode | null>(null);
  if (asked !== start) {
    setAsked(start);
    if (start) {
      setPicked(`state-${start}`);
      setQuery('');
    }
  }

  const choices = useMemo(() => {
    const homes = new Map<StateCode, number>();
    for (const property of properties) {
      const code = stateCode(property.state);
      if (code) homes.set(code, (homes.get(code) ?? 0) + 1);
    }
    const mine = [...homes].sort((a, b) => b[1] - a[1]).map(([code]) => code);
    const state = (code: StateCode, group: Choice['group']): Choice => ({
      id: `state-${code}`,
      label: STATE_NAMES[code],
      hint: homes.has(code) ? count(homes.get(code)!) : undefined,
      group,
      source: { kind: 'state', state: code },
      state: code,
      content: () => stateLease(code),
    });
    const list: Choice[] = [
      ...mine.slice(0, 4).map((code) => state(code, 'Suggested')),
      {
        id: 'general',
        label: 'General',
        hint: 'Any state',
        group: 'Suggested',
        source: { kind: 'general' },
        state: null,
        content: () => genericContent('General lease'),
      },
      {
        id: 'blank',
        label: 'Blank',
        group: 'Suggested',
        source: { kind: 'blank' },
        state: null,
        content: () => ({ ...genericContent('Untitled lease'), items: [] }),
      },
      ...templates.map((template): Choice => ({
        id: `copy-${template.id}`,
        label: template.name || 'Untitled lease',
        group: 'Your templates',
        source: { kind: 'copy', templateId: template.id },
        state: stateCode(template.state),
        content: () => contentOf(template),
      })),
      ...STATE_CODES.filter((code) => !mine.slice(0, 4).includes(code)).map((code) =>
        state(code, 'States'),
      ),
    ];
    return list;
  }, [properties, templates]);

  const text = query.trim().toLowerCase();
  const shown = choices.filter((choice) =>
    `${choice.label} ${choice.state ?? ''}`.toLowerCase().includes(text),
  );
  // A search that leaves the picked one out moves on to its first result.
  const choice =
    shown.find(({ id }) => id === picked) ?? shown[0] ?? choices.find(({ id }) => id === picked);
  const content = useMemo(() => choice?.content(), [choice]);
  const homes = choice?.state
    ? properties.filter((property) => stateCode(property.state) === choice.state)
    : [];

  useEffect(() => {
    if (paper.current) paper.current.scrollTop = 0;
  }, [choice?.id]);

  async function create() {
    if (!choice || busy) return;
    setBusy(true);
    try {
      const result = await createTemplateAction(
        choice.source,
        use && choice.source.kind === 'state' ? homes.map(({ id }) => id) : [],
      );
      if ('error' in result) toast.error(result.error);
      else return router.push(`/leases/templates/${result.id}`);
    } catch {
      toast.error('The template could not be created.');
    }
    setBusy(false);
  }

  return (
    <Dialog
      open={open}
      onClose={() => !busy && onClose()}
      title="New template"
      className={styles.gallery}
      footer={
        <>
          {choice?.source.kind === 'state' && homes.length > 0 && (
            <label className={styles.use}>
              <input
                type="checkbox"
                checked={use}
                onChange={(event) => setUse(event.target.checked)}
              />
              Use for{' '}
              {homes.length === 1 ? homes[0].name : `${homes.length} ${choice.label} properties`}
            </label>
          )}
          <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="primary"
            onClick={() => void create()}
            disabled={!shown.length || busy}
            aria-busy={busy || undefined}
          >
            {busy ? 'Creating…' : 'Create'}
          </Button>
        </>
      }
    >
      <div className={styles.choices}>
        <div className={styles.search}>
          <Glyph name="search" />
          <input
            type="search"
            value={query}
            aria-label="Search states and templates"
            placeholder="Search"
            data-autofocus=""
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && text) void create();
            }}
          />
        </div>
        <div role="radiogroup" aria-label="Start from">
          {(['Suggested', 'Your templates', 'States'] as const).map((group) => {
            const list = shown.filter((entry) => entry.group === group);
            if (!list.length) return null;
            return (
              <section key={group}>
                <h3>{group}</h3>
                {/* A state is found by its plate; a template of your own by its name. */}
                <div className={group === 'Your templates' ? undefined : styles.plates}>
                  {list.map((entry) => (
                    <label
                      key={entry.id}
                      className={cx(styles.choice, group === 'Your templates' && styles.row)}
                      data-hue={plateHue(entry.state)}
                    >
                      <input
                        type="radio"
                        name="template-source"
                        checked={entry.id === choice?.id}
                        onChange={() => setPicked(entry.id)}
                      />
                      {entry.source.kind === 'blank' ? (
                        <span className={styles.blank} aria-hidden="true">
                          <Glyph name="plus" />
                        </span>
                      ) : (
                        <StatePlate state={entry.state} plain className={styles.miniPlate} />
                      )}
                      <span>{entry.label}</span>
                      {entry.hint && <small>{entry.hint}</small>}
                    </label>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
        {!shown.length && <p className={styles.none}>No matches</p>}
      </div>
      <div
        className={styles.preview}
        ref={paper}
        tabIndex={0}
        role="region"
        aria-label="Preview"
        data-hue={plateHue(choice?.state ?? null)}
      >
        {choice && choice.source.kind !== 'blank' && (
          <StatePlate key={choice.id} state={choice.state} className={styles.hung} />
        )}
        {content && <TemplateSheet content={content} />}
        {choice?.source.kind === 'state' && (
          <p className={styles.legal}>
            Rules checked {LAW_CHECKED}. Have a local attorney review your lease.
          </p>
        )}
      </div>
    </Dialog>
  );
}
