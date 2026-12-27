'use client';

import Link from 'next/link';
import { useCallback, useState } from 'react';
import { loadLeaseRulesAction } from '@/app/(manager)/leases/rules/actions';
import { EVERYWHERE, leasePlace, type LeaseRules } from '@/lib/rules/core';
import { useLive } from '../look/live';
import { RuleDialog } from './RuleDialog';
import { RuleFolds } from './RuleFolds';
import { RuleList, useDesk } from './RuleList';
import styles from './rules.module.css';

const HEADING = 'lease-rules';

/** The house rules that go with a lease, wherever else they apply. */
export function LeaseRulesCard({
  leaseId,
  rules: given,
  started,
}: {
  leaseId: string;
  rules: LeaseRules;
  /** Before that it can't have any of its own. */
  started: boolean;
}) {
  const load = useCallback(() => loadLeaseRulesAction(leaseId), [leaseId]);
  const [data, reload] = useLive<LeaseRules | null>(given, load);
  // It can have ended in the meantime.
  const { rules, places, email, today } = data ?? { ...given, rules: [] };
  const desk = useDesk({ places, email, today }, rules, reload);
  const [adding, setAdding] = useState(false);
  if (!data || (!started && !rules.length)) return null;
  const nameOf = (place: string) => {
    if (place === EVERYWHERE) return 'All homes';
    return place === leasePlace(leaseId) ? 'This lease' : places[0]?.name;
  };
  return (
    <section className="card" aria-labelledby={HEADING}>
      <div className="card-header">
        <h2 id={HEADING}>House rules</h2>
        {started ? (
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => setAdding(true)}
          >
            Add rule
          </button>
        ) : (
          <Link className="section-link" href="/leases/rules" aria-label="All house rules">
            All <span aria-hidden="true">→</span>
          </Link>
        )}
      </div>
      {rules.length > 0 && (
        <div className={styles.card}>
          {started ? (
            <RuleList rules={rules} desk={desk} label={HEADING} placeName={nameOf} />
          ) : (
            <RuleFolds rules={rules} today={today} />
          )}
        </div>
      )}
      {adding && (
        <RuleDialog
          rule={null}
          place={leasePlace(leaseId)}
          places={places}
          email={email}
          onClose={() => setAdding(false)}
          onSaved={reload}
        />
      )}
    </section>
  );
}
