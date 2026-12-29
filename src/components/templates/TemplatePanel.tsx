'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { deleteLeaseTemplateAction } from '@/app/(manager)/leases/templates/actions';
import { homesText } from '@/lib/homes/look';
import { genericContent } from '@/lib/lease-create/generic-lease';
import { LAW_CHECKED, stateLease } from '@/lib/lease-create/state-leases';
import { contentOf } from '@/lib/lease-create/template-content';
import type { TemplateProperty, TemplateSummary } from '@/lib/lease-create/template-service';
import type { TemplateContent } from '@/lib/lease-create/templates';
import { STATE_NAMES, stateName, type StateCode } from '@/lib/lease-create/us-states';
import { TemplateSheet } from '../lease-document/TemplateSheet';
import look from '../look/look.module.css';
import { Door, MoreMenu, Panel } from '../look/Panel';
import { ConfirmDialog, cx, useToast } from '../ui';
import { Properties, saysUsers, usersOf } from './Properties';
import styles from './templates.module.css';

export const nameOf = ({ name }: Pick<TemplateSummary, 'name'>) => name || 'Untitled lease';

/** Beside the list: on a large screen always, on a phone once it was opened. */
function Beside({
  name,
  step,
  close,
  children,
}: {
  name: string;
  /** It has other buttons than before. */
  step?: string;
  /** Left out while nothing was opened. */
  close?: () => void;
  children: ReactNode;
}) {
  if (close)
    return (
      <Panel label={name} step={step} close={close} className={styles.panel}>
        {children}
      </Panel>
    );
  return (
    <aside className={cx(look.panel, styles.panel, styles.resting)} aria-label={name}>
      <div className={look.inner}>{children}</div>
    </aside>
  );
}

/** One of the landlord's own templates. */
export function OwnTemplate({
  template,
  archived,
  only,
  properties,
  choosing,
  setChoosing,
  busy,
  duplicate,
  archive,
  restore,
  removed,
  reload,
  close,
}: {
  template: TemplateSummary;
  /** It was put away. */
  archived: boolean;
  /** There is no other that a lease could start from. */
  only: boolean;
  properties: TemplateProperty[];
  /** Its properties are being chosen. */
  choosing: boolean;
  setChoosing: (choosing: boolean) => void;
  busy: boolean;
  duplicate: () => void;
  archive: () => void;
  restore: () => void;
  /** After it was deleted. */
  removed: () => Promise<void>;
  reload: () => Promise<void>;
  close?: () => void;
}) {
  const toast = useToast();
  const [asking, setAsking] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const { id, version, homes, usageCount } = template;
  const name = nameOf(template);
  const users = usersOf(id, properties);

  async function remove() {
    setDeleting(true);
    const result = await deleteLeaseTemplateAction(id).catch(() => ({
      error: 'The template could not be deleted.',
    }));
    setDeleting(false);
    if ('error' in result) return toast.error(result.error);
    setAsking(false);
    toast.success(`${name} deleted`);
    await removed();
  }

  return (
    <Beside name={name} step={archived ? 'archived' : undefined} close={close}>
      <Door
        title={name}
        word
        mark="ink"
        under={stateName(template.state) || 'Any state'}
        status={archived ? 'Archived' : version ? homesText(homes) : 'Not published'}
        close={close}
      />
      <div className={cx(look.acts, styles.acts)}>
        {archived ? (
          <button type="button" className="btn btn-primary" disabled={busy} onClick={restore}>
            Restore
          </button>
        ) : (
          <>
            {version > 0 && (
              <a
                className="btn btn-primary"
                href={`/leases/new?template=${encodeURIComponent(id)}`}
              >
                Use
              </a>
            )}
            <a
              className={cx('btn', version > 0 ? 'btn-secondary' : 'btn-primary')}
              href={`/leases/templates/${encodeURIComponent(id)}`}
            >
              Edit
            </a>
          </>
        )}
        <MoreMenu>
          <li>
            <button type="button" disabled={busy} onClick={duplicate}>
              Duplicate
            </button>
          </li>
          {!archived && (
            <li>
              <button type="button" disabled={busy || only} onClick={archive}>
                Archive
                {only && <small>Only one published</small>}
              </button>
            </li>
          )}
          <li>
            <button type="button" disabled={usageCount > 0} onClick={() => setAsking(true)}>
              Delete
              {usageCount > 0 && (
                <small>
                  In {usageCount} {usageCount === 1 ? 'lease' : 'leases'}
                </small>
              )}
            </button>
          </li>
        </MoreMenu>
      </div>
      {!archived && version > 0 && properties.length > 0 && (
        <section className={cx(look.sec, styles.used)} aria-labelledby="used-for">
          <div className={look.head}>
            <h2 id="used-for">Properties</h2>
            <button
              type="button"
              className={look.text}
              aria-expanded={choosing}
              onClick={() => setChoosing(!choosing)}
            >
              {choosing ? 'Done' : 'Change'}
            </button>
          </div>
          {choosing ? (
            <Properties template={template} properties={properties} reload={reload} />
          ) : (
            <p className={look.mute}>{saysUsers(users, properties.length)}</p>
          )}
        </section>
      )}
      <Paper content={contentOf(template)} />
      <ConfirmDialog
        open={asking}
        onClose={() => !deleting && setAsking(false)}
        title={`Delete ${name}?`}
        description={
          users.length
            ? `${users.length === 1 ? '1 property uses it and switches' : `${users.length} properties use it and switch`} to another template. This can’t be undone.`
            : 'Its versions are deleted too. This can’t be undone.'
        }
        confirmLabel={deleting ? 'Deleting…' : 'Delete'}
        pending={deleting}
        onConfirm={() => void remove()}
      />
    </Beside>
  );
}

/** A lease that comes with the app: for one state, or for any. */
export function ReadyLease({
  state,
  homes,
  busy,
  use,
  adopt,
  close,
}: {
  state: StateCode | null;
  /** How many homes the landlord has there. */
  homes: number;
  busy: boolean;
  /** Starts a lease with it. */
  use: () => void;
  /** Puts it among the landlord's own templates. */
  adopt: () => void;
  close: () => void;
}) {
  const content = useMemo(
    () => (state ? stateLease(state) : genericContent('General lease')),
    [state],
  );
  const name = state ? STATE_NAMES[state] : 'Any state';
  return (
    <Beside name={name} close={close}>
      <Door
        title={name}
        word
        mark="ink"
        under={state ? 'State template' : 'General template'}
        status={homes > 0 && homesText(homes)}
        close={close}
      />
      <div className={cx(look.acts, styles.acts)}>
        <button type="button" className="btn btn-primary" disabled={busy} onClick={use}>
          Use
        </button>
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={adopt}>
          Make it yours
        </button>
      </div>
      <Paper content={content}>
        {state && `Rules checked ${LAW_CHECKED}. `}Have a local attorney review your lease.
      </Paper>
    </Beside>
  );
}

/** The lease itself, small, with a word on the law under it. */
function Paper({ content, children }: { content: TemplateContent; children?: ReactNode }) {
  return (
    <div className={styles.desk}>
      <TemplateSheet content={content} small />
      {children && <p className={cx(look.mute, look.small)}>{children}</p>}
    </div>
  );
}
