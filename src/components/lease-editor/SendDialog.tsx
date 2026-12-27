'use client';

import type { OwnerChoice } from '@/app/(manager)/owners/actions';
import { ChargeTable } from '@/components/lease-document/LeaseSheet';
import look from '@/components/look/look.module.css';
import { ChooseOwner } from '@/components/owners/ChooseOwner';
import { Icon } from '@/components/shell/Icons';
import { Dialog } from '@/components/ui';
import { leaseLimits } from '@/lib/lease-create/fees';
import { longDate } from '@/lib/lease-create/format';
import { money, moveInCharges } from '@/lib/lease-create/lease-summary';
import type { WizardDraft } from '@/lib/lease-create/types';
import { parseLeaseDate } from '@/lib/leases/core';
import type { SavedOwner } from '@/lib/owners/service';
import { initials } from '@/lib/properties/format';
import type { Update } from './controls';
import type { LeaseFile } from './Files';
import styles from './editor.module.css';

export type Signer = {
  id: string;
  name: string;
  /** What their signature stands for. */
  role: string;
  /** Where the lease is sent. */
  email?: string | null;
  landlord?: boolean;
  /** The person looking at this. */
  you?: boolean;
  /** What keeps them from signing online. */
  problem: string | null;
};

/** The control each of a state's limits is about. */
const LIMITED = {
  deposit: ['Deposit', 'security_deposit'],
  lateFee: ['Late fee', 'late_fee'],
  graceDays: ['Late after', 'grace_period_days'],
} as const;

/** What starting the lease charges today, from the same rules the ledger uses. */
function MoveInCharges({ draft, today }: { draft: WizardDraft; today: string }) {
  const start = parseLeaseDate(draft.startDate);
  const moveIn = moveInCharges(draft, parseLeaseDate(today) ?? undefined);
  if (!start || !moveIn) return null;
  const [next] = moveIn.recurring;
  // Nobody moves in when a lease is renewed.
  const total = draft.heldDeposit ? 'Due at start' : 'Due at move-in';
  return (
    <section data-testid="charges-preview">
      <h3>Charges</h3>
      <ChargeTable
        label={total}
        rows={[
          ...moveIn.rows.map((row) => ({
            label: row.label,
            when: '',
            amount: money(row.amountCents),
          })),
          { label: total, when: longDate(start), amount: money(moveIn.totalCents), total: true },
          ...(next
            ? [{ label: 'Next rent', when: longDate(next.date), amount: money(next.amountCents) }]
            : []),
        ]}
      />
    </section>
  );
}

/** The last look before the lease goes out: who signs, what is charged, what goes with it. */
export function SendDialog({
  open,
  onClose,
  draft,
  update,
  refused,
  signers,
  ownerEmail,
  property,
  owners,
  onOwner,
  today,
  files,
  busy,
  onGo,
  onStart,
}: {
  open: boolean;
  onClose: () => void;
  draft: WizardDraft;
  update: Update;
  /** Why it could not be sent. */
  refused: string;
  signers: Signer[];
  ownerEmail?: string;
  property: { id: string; name: string };
  /** Who can be made the property's owner while it has none. */
  owners: SavedOwner[];
  onOwner: (choice: OwnerChoice) => void;
  today: string;
  files: LeaseFile[];
  /** What it is busy with. */
  busy: string | null;
  /** To the control that sets a value or a condition. */
  onGo: (token: string) => void;
  onStart: (send: boolean) => void;
}) {
  const checks = [
    ...leaseLimits(draft).map(({ part, message }) => {
      const [name, token] = LIMITED[part];
      return { name, message, token };
    }),
    ...(draft.tenantUtilities.length || draft.landlordUtilities.length
      ? []
      : [{ name: 'Utilities', message: 'Nobody pays them', token: 'TENANT_UTILITIES' }]),
  ];
  const signed = files.filter((file) => file.kind === 'ADDENDUM' && !file.leftOut);
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Send to sign"
      footer={
        <>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={busy !== null}
            onClick={() => onStart(false)}
          >
            {busy === 'start' ? 'Starting…' : 'Start without sending'}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            data-autofocus
            disabled={busy !== null}
            onClick={() => onStart(true)}
          >
            {busy === 'send' ? 'Sending…' : 'Send'}
          </button>
        </>
      }
    >
      {open && (
        <div className={styles.send}>
          {refused && (
            <p className={styles.refused} role="alert">
              {refused}
            </p>
          )}
          <section>
            <h3>Signers</h3>
            <ul className={styles.list} aria-label="Signers">
              {signers.map((signer) => (
                <li key={signer.id} className={styles.signer}>
                  <span className={look.face} aria-hidden="true">
                    {initials(signer.name)}
                  </span>
                  <span>
                    <b>
                      {signer.name}
                      {signer.you && ' (you)'}
                    </b>
                    <small>
                      {signer.role}
                      {!signer.you && signer.email && ` · ${signer.email}`}
                    </small>
                  </span>
                  <em data-bad={signer.problem ? '' : undefined}>{signer.problem ?? 'Ready'}</em>
                  {signer.problem && (
                    <span className={styles.fix}>
                      {!signer.landlord ? (
                        <a className={look.text} href={`/tenants/${signer.id}#login`}>
                          Open tenant
                        </a>
                      ) : ownerEmail ? (
                        <button
                          type="button"
                          className={look.text}
                          onClick={() => update({ lessorEmail: ownerEmail })}
                        >
                          Use {ownerEmail}
                        </button>
                      ) : (
                        <ChooseOwner
                          property={property}
                          owners={owners}
                          className={look.text}
                          onChosen={onOwner}
                        />
                      )}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </section>
          {checks.length > 0 && (
            <section>
              <h3>To check</h3>
              <ul className={styles.todo}>
                {checks.map(({ name, message, token }) => (
                  <li key={token}>
                    <button type="button" onClick={() => onGo(token)}>
                      <span>
                        <b>{name}</b> {message}
                      </span>
                      <Icon name="right" size={16} weight={2} />
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <MoveInCharges draft={draft} today={today} />
          {signed.length > 0 && (
            <section>
              <h3>Signed with the lease</h3>
              <ul className={styles.list}>
                {signed.map((file) => (
                  <li key={file.id}>{file.name}</li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </Dialog>
  );
}
