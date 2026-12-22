'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { plateHue, StatePlate } from '@/components/art/StatePlate';
import { ConfirmDialog, RowMenu, useToast } from '@/components/ui';
import { chipLook } from '@/components/lease-document/TemplateSheet';
import { fillWording } from '@/lib/lease-create/fields';
import { contentOf } from '@/lib/lease-create/template-content';
import type { TemplateProperty, TemplateSummary } from '@/lib/lease-create/template-service';
import { STATE_CODES, STATE_NAMES, stateCode, stateName } from '@/lib/lease-create/us-states';
import { createTemplateAction, deleteLeaseTemplateAction } from './actions';
import { NewTemplate } from './NewTemplate';
import styles from './templates.module.css';

const LIBRARY = '/leases/templates';
const count = (number: number, one: string, many = `${one}s`) =>
  `${number} ${number === 1 ? one : many}`;

export function TemplateLibrary({
  templates,
  properties,
  creating,
}: {
  templates: TemplateSummary[];
  properties: TemplateProperty[];
  /** Opens the picker, on a state when it names one. */
  creating?: string;
}) {
  const router = useRouter();
  return (
    <>
      <ul className={styles.grid} aria-label="Lease templates">
        {templates.map((template) => (
          <TemplateCard
            key={template.id}
            template={template}
            homes={properties
              .filter((property) => property.defaultLeaseTemplateId === template.id)
              .map((property) => property.name)}
          />
        ))}
      </ul>
      <section className={styles.states} aria-labelledby="state-leases">
        <h2 id="state-leases">State leases</h2>
        <ul>
          {STATE_CODES.map((code) => (
            <li key={code}>
              <Link
                className={styles.choice}
                href={`${LIBRARY}?new=${code}`}
                scroll={false}
                data-hue={plateHue(code)}
              >
                <StatePlate state={code} plain className={styles.miniPlate} />
                <span>{STATE_NAMES[code]}</span>
              </Link>
            </li>
          ))}
        </ul>
      </section>
      <NewTemplate
        open={creating !== undefined}
        start={stateCode(creating)}
        onClose={() => router.replace(LIBRARY, { scroll: false })}
        templates={templates}
        properties={properties}
      />
    </>
  );
}

function TemplateCard({ template, homes }: { template: TemplateSummary; homes: string[] }) {
  const name = template.name || 'Untitled lease';
  const state = stateName(template.state);
  const href = `${LIBRARY}/${template.id}`;
  return (
    <li className={styles.card} data-hue={plateHue(stateCode(template.state))}>
      <Thumbnail template={template} />
      <div className={styles.cardBody}>
        <div className={styles.cardHead}>
          <h2>
            <Link href={href}>{name}</Link>
          </h2>
          <CardMenu template={template} name={name} homes={homes.length} />
        </div>
        <p className={styles.tags}>
          {state && <span className={styles.state}>{state}</span>}
          <span>{template.version ? `Version ${template.version}` : 'Not published'}</span>
          {template.hasDraft && template.version > 0 && <span className="badge info">Draft</span>}
        </p>
        <p className={styles.usage}>
          <span>{count(template.usageCount, 'lease')}</span>
          <span title={homes.join(', ') || undefined}>
            {count(homes.length, 'property', 'properties')}
          </span>
        </p>
      </div>
    </li>
  );
}

/** The first page of the lease itself, small enough to recognise and not to read, and its plate. */
function Thumbnail({ template }: { template: TemplateSummary }) {
  const look = chipLook(contentOf(template));
  return (
    <div className={styles.thumb} aria-hidden="true">
      <div className={styles.page}>
        <strong>Residential lease</strong>
        {template.items.slice(0, 7).map((item, index) => (
          <p key={item.id}>
            <b>
              {index + 1}. {item.title}
            </b>
            {fillWording(item.body, (key) => look(key).text)}
          </p>
        ))}
      </div>
      <StatePlate state={stateCode(template.state)} className={styles.plate} />
    </div>
  );
}

function CardMenu({
  template,
  name,
  homes,
}: {
  template: TemplateSummary;
  name: string;
  /** How many properties start their leases from it. */
  homes: number;
}) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);

  async function run<T extends object>(
    request: Promise<T | { error: string }>,
    fallback: string,
    done: (result: T) => void,
  ) {
    setBusy(true);
    try {
      const result = await request;
      if ('error' in result && typeof result.error === 'string') toast.error(result.error);
      else done(result as T);
    } catch {
      toast.error(fallback);
    } finally {
      setBusy(false);
    }
  }

  return (
    <RowMenu label={`More for ${name}`} className={styles.menu}>
      <button
        type="button"
        disabled={busy}
        onClick={() =>
          void run(
            createTemplateAction({ kind: 'copy', templateId: template.id }),
            'The template could not be duplicated.',
            ({ id }) => router.push(`${LIBRARY}/${id}`),
          )
        }
      >
        Duplicate
      </button>
      {template.version > 0 && (
        <Link href={`${LIBRARY}/${template.id}?tab=properties`}>Set properties</Link>
      )}
      {template.usageCount ? (
        <button type="button" disabled>
          Delete <small>In {count(template.usageCount, 'lease')}</small>
        </button>
      ) : (
        <>
          <button
            type="button"
            className="danger"
            disabled={busy}
            onClick={() => setConfirming(true)}
          >
            Delete
          </button>
          <ConfirmDialog
            open={confirming}
            onClose={() => !busy && setConfirming(false)}
            title={`Delete ${name}?`}
            description={
              homes
                ? `${homes === 1 ? '1 property uses it and switches' : `${homes} properties use it and switch`} to another template. This can’t be undone.`
                : 'Its versions are deleted too. This can’t be undone.'
            }
            confirmLabel={busy ? 'Deleting…' : 'Delete'}
            pending={busy}
            onConfirm={() =>
              void run(
                deleteLeaseTemplateAction(template.id),
                'The template could not be deleted.',
                () => {
                  setConfirming(false);
                  toast.success(`${name} deleted`);
                  router.refresh();
                },
              )
            }
          />
        </>
      )}
    </RowMenu>
  );
}
