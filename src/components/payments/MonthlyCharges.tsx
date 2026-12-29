'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { SaveDialog } from '@/app/(manager)/leases/SaveDialog';
import { removeExtraAction, saveExtraAction } from '@/app/(manager)/payments/actions';
import { EntryDialog } from '@/components/returns/EntryDialog';
import { cx, RowMenu, useToast } from '@/components/ui';
import { FROM_START } from '@/lib/leases/term-fields';
import { extrasCents } from '@/lib/ledger/core';
import { partText, whenText, type ExtraView } from '@/lib/ledger/extras';
import type { ExtraProblems } from '@/lib/ledger/payment-input';
import { signedMoney } from '@/lib/ledger/statement';
import { Fold } from '../look/Fold';
import { useEntry } from '../look/useEntry';
import { ExtraNotes, useExtra } from './extra-entry';
import { EXTRA_WAYS, ExtraFields, SinceField, Ways, nounOf, wayOf } from './ExtraFields';
import styles from './monthly-charges.module.css';

type EntryProps = { leaseId: string; extra: ExtraView; onClose: () => void };

/** What a lease charges each month besides its rent, and what is taken off it, to be changed by hand. */
export function MonthlyCharges({
  leaseId,
  rentCents,
  extras,
}: {
  leaseId: string;
  /** The rent alone. */
  rentCents: number;
  extras: ExtraView[];
}) {
  const [now, coming, over] = (['now', 'coming', 'over'] as const).map((state) =>
    extras.filter((extra) => extra.state === state),
  );
  const row = (extra: ExtraView) => <Row key={extra.id} leaseId={leaseId} extra={extra} />;
  const line = (name: string, cents: number) => (
    <li className={styles[name.toLowerCase()]}>
      <span className={styles.what}>{name}</span>
      <span className={styles.amount}>{signedMoney(cents)}</span>
    </li>
  );
  return (
    <section className={cx('card', styles.card)} aria-labelledby="monthly-charges">
      <div className="card-header">
        <h2 id="monthly-charges">Monthly charges</h2>
      </div>
      <ul className={styles.rows}>
        {line('Rent', rentCents)}
        {now.map(row)}
        {now.length > 0 && line('Total', Math.max(0, rentCents + extrasCents(now)))}
        {coming.map(row)}
      </ul>
      {over.length > 0 && (
        <Fold id="ended-charges" name="Ended" says={over.length}>
          <ul className={styles.rows}>{over.map(row)}</ul>
        </Fold>
      )}
    </section>
  );
}

function Row({ leaseId, extra }: Omit<EntryProps, 'onClose'>) {
  const [open, setOpen] = useState<'edit' | 'remove' | null>(null);
  const entry = { leaseId, extra, onClose: () => setOpen(null) };
  const when = whenText(extra);
  return (
    <li data-state={extra.state}>
      <span className={styles.what}>
        {extra.name}
        {when && <small>{when}</small>}
      </span>
      <span className={styles.amount}>{signedMoney(extra.cents)}</span>
      <span className={cx('row-end', styles.menu)}>
        <RowMenu label={`More about ${extra.name}`} closes>
          <button type="button" onClick={() => setOpen('edit')}>
            Edit
          </button>
          <button type="button" className="danger" onClick={() => setOpen('remove')}>
            Remove
          </button>
        </RowMenu>
      </span>
      {open === 'edit' && <EditExtra {...entry} />}
      {open === 'remove' && createPortal(<RemoveExtra {...entry} />, document.body)}
    </li>
  );
}

function EditExtra({ leaseId, extra, onClose }: EntryProps) {
  const [way, setWay] = useState(wayOf(extra));
  const entry = useExtra(leaseId);
  const { choices, loading, failed, question, forget, save } = entry;
  return (
    <EntryDialog<ExtraProblems>
      noun={nounOf(way)}
      id={extra.id}
      verb={question ? 'Confirm' : undefined}
      onChange={forget}
      onSave={(id, data) => save((form) => saveExtraAction(id, form), data)}
      onClose={onClose}
    >
      {(problems) => (
        <>
          <input type="hidden" name="leaseId" value={leaseId} />
          <input type="hidden" name="was" value={extra.was} />
          <Ways ways={EXTRA_WAYS} chosen={way} choose={setWay} />
          <ExtraFields
            discount={way === 'discount'}
            {...{ extra, choices, loading, failed, problems }}
          />
          <ExtraNotes {...entry} />
        </>
      )}
    </EntryDialog>
  );
}

function RemoveExtra({ leaseId, extra, onClose }: EntryProps) {
  const router = useRouter();
  const toast = useToast();
  const charge = useExtra(leaseId);
  const [since, setSince] = useState('');
  const { save, ...entry } = useEntry<ExtraProblems>({
    noun: 'change',
    id: extra.id,
    onSave: (id, data) => charge.save((form) => removeExtraAction(id!, form), data),
    onSaved: () => {
      onClose();
      toast.success(`${extra.name} removed`);
      router.refresh();
    },
  });
  return (
    <SaveDialog
      title={`Remove this ${nounOf(wayOf(extra))}?`}
      description={`${partText(extra)} a month`}
      size="sm"
      verb={charge.question ? 'Confirm' : 'Remove'}
      busy="Removing…"
      waits={extra.halfway && charge.loading}
      tone="danger"
      entry={entry}
      save={save}
      close={onClose}
    >
      <input type="hidden" name="leaseId" value={leaseId} />
      <input type="hidden" name="was" value={extra.was} />
      {extra.halfway && (
        <div onChange={charge.forget}>
          <SinceField
            label="From"
            chosen={since}
            choose={setSince}
            choices={charge.choices}
            loading={charge.loading}
            failed={charge.failed}
            from={(extra.starts && extra.from) || FROM_START}
            until={extra.until ?? ''}
            problem={entry.problems.since}
          />
        </div>
      )}
      <ExtraNotes {...charge} />
    </SaveDialog>
  );
}
