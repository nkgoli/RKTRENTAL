'use client';

import { useState } from 'react';
import { loadRulesAction, putBackRuleAction } from '@/app/(manager)/leases/rules/actions';
import type { RulePage } from '@/lib/rules/core';
import type { ReadyRule } from '@/lib/rules/ready';
import { Fold } from '../look/Fold';
import { useLive } from '../look/live';
import look from '../look/look.module.css';
import { LocalTime } from '../lease-document/LocalTime';
import { Icon } from '../shell/Icons';
import { ReadyRules, RuleDialog } from './RuleDialog';
import { RuleList, useDesk, type Desk } from './RuleList';
import styles from './rules.module.css';

/** What a landlord asks of tenants besides the lease, by where it applies. */
export function RulesView({ page: given }: { page: RulePage }) {
  const [page, reload] = useLive(given, loadRulesAction);
  const { groups, places, email, removed } = page;
  const desk = useDesk(
    page,
    groups.flatMap(({ rules }) => rules),
    reload,
  );
  /** What a new one begins with, while there is one. */
  const [adding, setAdding] = useState<{ start?: ReadyRule } | null>(null);
  return (
    <div className={look.body}>
      <div className={look.main}>
        <div className={look.top}>
          <h1>House rules</h1>
          <button type="button" className="btn btn-primary" onClick={() => setAdding({})}>
            <Icon name="plus" size={18} weight={2} />
            Add rule
          </button>
        </div>
        {groups.map(({ place, name, people, rules }) => (
          <section key={place} className={styles.group} aria-labelledby={`at-${place}`}>
            <div className={styles.where}>
              <h2 id={`at-${place}`}>{name}</h2>
              {people && <p>{people}</p>}
            </div>
            <RuleList rules={rules} desk={desk} label={`at-${place}`} placeName={() => name} />
          </section>
        ))}
        {!groups.length && (
          <section className={styles.none} aria-label="No house rules yet">
            <h2>None yet</h2>
            <ReadyRules pick={(start) => setAdding({ start })} />
          </section>
        )}
        {removed.length > 0 && <Removed removed={removed} desk={desk} />}
      </div>
      {adding && (
        <RuleDialog
          rule={null}
          start={adding.start}
          places={places}
          email={email}
          onClose={() => setAdding(null)}
          onSaved={reload}
        />
      )}
    </div>
  );
}

/** Those that no longer apply. */
function Removed({ removed, desk: { act, pending } }: Pick<RulePage, 'removed'> & { desk: Desk }) {
  return (
    <section className={styles.removed} aria-label="Removed">
      <Fold id="removed" name="Removed" says={removed.length}>
        <ul>
          {removed.map(({ id, title, name, removedAt }) => (
            <li key={id}>
              <span>
                {title}
                <small>
                  {name} · <LocalTime value={removedAt} dateOnly />
                </small>
              </span>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={pending}
                aria-label={`Put back ${title}`}
                onClick={() => act(() => putBackRuleAction(id))}
              >
                Put back
              </button>
            </li>
          ))}
        </ul>
      </Fold>
    </section>
  );
}
