'use client';

import { useEffect, useState } from 'react';
import {
  putBackRuleAction,
  removeRuleAction,
  tellRuleAction,
} from '@/app/(manager)/leases/rules/actions';
import { ruleAnchor, sinceText, type Rule, type RulePage, type Told } from '@/lib/rules/core';
import { useAct } from '../look/act';
import { useToday } from '../look/day';
import look from '../look/look.module.css';
import { MoreMenu } from '../look/Panel';
import { MailNote } from '../mail/MailNote';
import { Check, ConfirmDialog, cx, Dots, useToast } from '../ui';
import { RuleDialog } from './RuleDialog';
import { RuleWords } from './RuleWords';
import styles from './rules.module.css';

/** How long after a rule was saved to look whether its emails have left. They wait for a minute. */
const LOOKS = [2, 8, 25, 40, 20, 60, 120];
/** A removed rule can be put back that long without opening the list of them. */
const UNDO_MS = 20_000;

/** What everything here works with. */
export type Desk = Pick<RulePage, 'places' | 'email' | 'today'> & {
  act: ReturnType<typeof useAct>[0];
  pending: boolean;
  reload: () => Promise<void>;
};

/** Loads the rules again while emails about them are on their way. */
export function useDesk(
  { places, email, today }: Pick<RulePage, 'places' | 'email' | 'today'>,
  rules: readonly Rule[],
  reload: () => Promise<void>,
): Desk {
  const [act, pending] = useAct(reload);
  const waiting = rules
    .filter(({ told }) => told.mail === 'soon')
    .map(({ id }) => id)
    .join();
  useEffect(() => {
    if (!waiting) return;
    let next = 0;
    let timer: ReturnType<typeof setTimeout>;
    const again = () => {
      if (next < LOOKS.length)
        timer = setTimeout(() => {
          if (document.hidden) again();
          else void reload().then(again);
        }, LOOKS[next++] * 1000);
    };
    again();
    return () => clearTimeout(timer);
  }, [waiting, reload]);
  return { places, email, today, act, pending, reload };
}

/** Whether tenants have been told, and who hasn't. */
function Word({ told: { mail, missed } }: { told: Told }) {
  const says =
    mail === 'soon'
      ? 'Emailing tenants…'
      : mail === 'none'
        ? !missed && 'Not emailed'
        : mail && <MailNote mail={mail} name="tenants" />;
  if (!says && !missed) return null;
  return (
    <p className={styles.told}>
      <Dots items={[says, missed && <span className={styles.missed}>No email to {missed}</span>]} />
    </p>
  );
}

/** Rules one below the other, each with what can be done about it. */
export function RuleList({
  rules,
  desk,
  label,
  placeName,
}: {
  rules: readonly Rule[];
  desk: Desk;
  /** The heading they stand under. */
  label: string;
  /** What the place of a rule is called. Said of each where they come from several. */
  placeName: (place: string) => string | undefined;
}) {
  const { places, email, act, pending, reload } = desk;
  const today = useToday(desk.today);
  const toast = useToast();
  const [editing, setEditing] = useState<Rule | null>(null);
  const [removing, setRemoving] = useState<Rule | null>(null);
  const [tell, setTell] = useState(true);
  const several = new Set(rules.map(({ place }) => place)).size > 1;

  const remove = ({ id }: Rule) =>
    act(
      () => removeRuleAction(id, tell),
      () => {
        setRemoving(null);
        toast.push({
          message: 'Rule removed',
          tone: 'success',
          duration: UNDO_MS,
          action: { label: 'Undo', onClick: () => act(() => putBackRuleAction(id)) },
        });
      },
    );
  return (
    <>
      <ul className={styles.rules} aria-labelledby={label}>
        {rules.map((rule) => {
          const { id, title, startsOn, place, told } = rule;
          return (
            <li key={id} id={ruleAnchor(id)}>
              <div className={styles.head}>
                <h3>{title}</h3>
                <span className={cx(look.mute, look.num, styles.since)}>
                  {startsOn > today && (
                    <i className={look.dot} data-mark="way" aria-hidden="true" />
                  )}
                  {sinceText(startsOn, today)}
                </span>
                <MoreMenu label={`More about ${title}`} className={styles.more}>
                  <li>
                    <button type="button" onClick={() => setEditing(rule)}>
                      Edit
                    </button>
                  </li>
                  {email && told.again && told.mail !== 'soon' && (
                    <li>
                      <button
                        type="button"
                        disabled={pending}
                        onClick={() => act(() => tellRuleAction(id))}
                      >
                        Email tenants
                      </button>
                    </li>
                  )}
                  <li>
                    <a href={`/leases/rules/${id}/print`} target="_blank" rel="noreferrer">
                      Print
                    </a>
                  </li>
                  <li>
                    <button
                      type="button"
                      onClick={() => {
                        setTell(true);
                        setRemoving(rule);
                      }}
                    >
                      Remove
                    </button>
                  </li>
                </MoreMenu>
              </div>
              {several && placeName(place) && <p className={styles.place}>{placeName(place)}</p>}
              <RuleWords {...rule} />
              {email && <Word told={told} />}
            </li>
          );
        })}
      </ul>
      {editing && (
        <RuleDialog
          rule={editing}
          place={editing.place}
          placeName={placeName(editing.place)}
          places={places}
          email={email}
          onClose={() => setEditing(null)}
          onSaved={reload}
        />
      )}
      {removing && (
        <ConfirmDialog
          open
          onClose={() => setRemoving(null)}
          title={`Remove “${removing.title}”?`}
          confirmLabel={pending ? 'Removing…' : 'Remove'}
          pending={pending}
          onConfirm={() => remove(removing)}
        >
          {email && removing.told.ever && (
            <Check
              label="Email tenants"
              checked={tell}
              onChange={(event) => setTell(event.target.checked)}
            />
          )}
        </ConfirmDialog>
      )}
    </>
  );
}
