'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type MouseEvent } from 'react';
import {
  createTemplateAction,
  loadTemplatesAction,
  readyTemplateAction,
} from '@/app/(manager)/leases/templates/actions';
import { homesText } from '@/lib/homes/look';
import type {
  ReadyMade,
  TemplateList,
  TemplateSource,
  TemplateSummary,
} from '@/lib/lease-create/template-service';
import { stateCode, stateName, type StateCode } from '@/lib/lease-create/us-states';
import { useAddress } from '../look/address';
import { useLive } from '../look/live';
import look from '../look/look.module.css';
import { MoreMenu } from '../look/Panel';
import { Icon } from '../shell/Icons';
import { cx, Dots, useToast } from '../ui';
import { nearOf } from './Properties';
import { StateMap } from './StateMap';
import { nameOf, OwnTemplate, ReadyLease } from './TemplatePanel';
import styles from './templates.module.css';

const ADDRESS = ['template', 'new'] as const;
const PAGE = '/leases/templates';
const LEASES = '/leases';
/** In the address, the lease that is for no state in particular. */
const ANY = 'any';

const addressOf = (name: (typeof ADDRESS)[number], value: string) =>
  `${PAGE}?${new URLSearchParams({ [name]: value })}`;
const editorOf = (id: string) => `${PAGE}/${encodeURIComponent(id)}`;

/** The landlord's homes in each state, the state with the most of them first. */
function homesByState({ properties }: TemplateList): Map<StateCode, number> {
  const homes = new Map<StateCode, number>();
  for (const { state, homes: count } of properties) {
    const code = stateCode(state);
    if (code) homes.set(code, (homes.get(code) ?? 0) + count);
  }
  return new Map([...homes].sort((a, b) => b[1] - a[1]));
}

/** The landlord's own templates and a lease for each state, and beside them the one that is open. */
export function TemplatesView({ list: given }: { list: TemplateList }) {
  const [list, reload] = useLive(given, loadTemplatesAction);
  const { values, show, open, close } = useAddress(ADDRESS);
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  /** The one that was just added. */
  const [added, setAdded] = useState('');
  /** Whose properties are being chosen. */
  const [choosing, setChoosing] = useState('');
  const { properties } = list;
  const templates = [...list.templates].sort((a, b) => b.homes - a.homes);
  const homes = homesByState(list);
  const own = templates.find(({ id }) => id === values.template);
  // "1" is a new template, wherever the landlord's homes are.
  const state = stateCode(values.new === '1' ? [...homes.keys()][0] : values.new);
  const ready = !own && values.new ? (state ?? ANY) : '';
  const opened = own?.id ?? ready;
  const shown = own ?? (ready ? undefined : templates[0]);

  // Closing it leaves the keyboard where it was opened from.
  const last = useRef('');
  useEffect(() => {
    const link = document.querySelector<HTMLElement>(
      `[data-from="${CSS.escape(opened || last.current)}"]`,
    );
    if (last.current && !opened && document.activeElement === document.body)
      link?.focus({ preventScroll: true });
    if (opened !== last.current) link?.scrollIntoView?.({ block: 'nearest' });
    last.current = opened;
  }, [opened]);

  const see = (changes: Partial<typeof values>) =>
    (opened ? show : open)({ template: '', new: '', ...changes });
  const follow = (event: MouseEvent, changes: Partial<typeof values>) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    see(changes);
  };
  const shut = () => close({ template: '', new: '' });

  const run = async (
    act: () => Promise<{ id: string } | { error: string }>,
    then: (id: string) => unknown,
  ) => {
    if (busy) return;
    setBusy(true);
    try {
      const result = await act();
      if ('error' in result) toast.error(result.error);
      else await then(result.id);
    } catch {
      toast.error('That could not be done. Try again.');
    } finally {
      setBusy(false);
    }
  };
  const go = (href: string) => window.location.assign(href);
  const add = (source: TemplateSource, near = false) =>
    run(
      () => createTemplateAction(source),
      async (id) => {
        await reload();
        setAdded(id);
        setChoosing(near ? id : '');
        see({ template: id });
      },
    );
  const source: ReadyMade = state ? { kind: 'state', state } : { kind: 'general' };

  return (
    <div className={look.body}>
      <div className={cx(look.main, styles.main)}>
        <div className={look.top}>
          <h1>Templates</h1>
          <div className={cx(look.side, styles.beside)}>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy}
              onClick={() =>
                void run(
                  () => createTemplateAction({ kind: 'blank' }),
                  (id) => go(editorOf(id)),
                )
              }
            >
              Blank template
            </button>
            <MoreMenu>
              <li>
                <Link href={LEASES}>All leases</Link>
              </li>
            </MoreMenu>
          </div>
        </div>
        <section className={styles.yours} aria-labelledby="yours">
          <h2 id="yours">Yours</h2>
          <ul>
            {templates.map((template) => (
              <Row
                key={template.id}
                template={template}
                on={template === shown}
                standing={
                  !template.version
                    ? 'Not published'
                    : template.id === added && !template.homes
                      ? 'New'
                      : homesText(template.homes)
                }
                follow={(event) => follow(event, { template: template.id })}
              />
            ))}
          </ul>
        </section>
        <section className={styles.states} aria-labelledby="by-state">
          <div className={look.head}>
            <h2 id="by-state">By state</h2>
            <a
              className={look.text}
              href={addressOf('new', ANY)}
              data-from={ANY}
              aria-current={ready === ANY ? 'true' : undefined}
              onClick={(event) => follow(event, { new: ANY })}
            >
              Any state
            </a>
          </div>
          <StateMap
            chosen={ready}
            homes={homes}
            href={(code) => addressOf('new', code)}
            pick={(event, code) => follow(event, { new: code })}
          />
        </section>
      </div>
      {shown ? (
        <OwnTemplate
          key={shown.id}
          template={shown}
          properties={properties}
          choosing={choosing === shown.id}
          setChoosing={(on) => setChoosing(on ? shown.id : '')}
          busy={busy}
          duplicate={() => void add({ kind: 'copy', templateId: shown.id })}
          removed={async () => {
            if (own) shut();
            await reload();
          }}
          reload={reload}
          close={own && shut}
        />
      ) : (
        ready && (
          <ReadyLease
            state={state}
            homes={(state && homes.get(state)) ?? 0}
            busy={busy}
            use={() =>
              void run(
                () => readyTemplateAction(source),
                (id) => go(`/leases/new?${new URLSearchParams({ template: id })}`),
              )
            }
            adopt={() => void add(source, nearOf(state, properties).length > 0)}
            close={shut}
          />
        )
      )}
    </div>
  );
}

function Row({
  template,
  on,
  standing,
  follow,
}: {
  template: TemplateSummary;
  on: boolean;
  /** How many homes use it, or that it cannot be used yet. */
  standing: string;
  follow: (event: MouseEvent) => void;
}) {
  const name = nameOf(template);
  const changed = template.version > 0 && template.hasDraft;
  return (
    <li className={styles.row}>
      <a
        className={look.open}
        href={addressOf('template', template.id)}
        data-from={template.id}
        aria-current={on ? 'true' : undefined}
        onClick={follow}
      >
        <span className={look.plate}>
          <Icon name="file" size={20} />
        </span>
        <span className={look.what}>
          <b>{name}</b>
          <span className={cx(look.mute, look.small)}>
            <Dots
              items={[stateName(template.state) || 'Any state', changed && 'Unpublished changes']}
            />
          </span>
        </span>
      </a>
      <span className={cx(look.mute, look.num)}>{standing}</span>
      <a className="btn btn-secondary" href={editorOf(template.id)} aria-label={`Edit: ${name}`}>
        Edit
      </a>
    </li>
  );
}
