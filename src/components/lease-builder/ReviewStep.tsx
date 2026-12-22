'use client';

import type { Ref } from 'react';
import ws from '@/components/lease-document/workspace.module.css';
import { ChooseOwner } from '@/components/owners/ChooseOwner';
import { Avatar } from '@/components/ui/Badge';
import { leaseLimits } from '@/lib/lease-create/fees';
import { STEP, WIZARD_STEPS, type WizardDraft } from '@/lib/lease-create/types';
import type { SavedOwner } from '@/lib/owners/service';
import { initials } from '@/lib/properties/format';
import type { OwnerChoice } from '@/app/(manager)/owners/actions';
import type { StepProps } from './controls';
import { Files, type LeaseFile } from './Files';
import { MoveInCharges } from './RentStep';
import { Glyph } from './icons';
import { STEP_LOOKS } from './step-looks';
import styles from './lease-builder.module.css';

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
export type Unfinished = { message: string; step: number };

export function ReviewStep({
  draft,
  update,
  unfinished,
  refused,
  attention,
  signers,
  ownerEmail,
  property,
  owners,
  onOwner,
  charges,
  leaseId,
  files,
  onFiles,
  onGo,
}: Pick<StepProps, 'update'> & {
  draft: WizardDraft;
  unfinished: Unfinished[];
  /** Why the server would not start the lease. */
  refused: string;
  /** What to look at when the lease cannot start yet. */
  attention: Ref<HTMLElement>;
  signers: Signer[];
  ownerEmail?: string;
  property: { id: string; name: string };
  /** Who can be made the property's owner while it has none. */
  owners: SavedOwner[];
  onOwner: (choice: OwnerChoice) => void;
  /** Today's date, when what is due has to be listed here. */
  charges: string | null;
  leaseId: string | null;
  files: LeaseFile[];
  onFiles: (recipe: (files: LeaseFile[]) => LeaseFile[]) => void;
  onGo: (step: number) => void;
}) {
  const checks: Unfinished[] = [
    ...leaseLimits(draft).map(({ message }) => ({ message, step: STEP.rent })),
    ...(draft.tenantUtilities.length || draft.landlordUtilities.length
      ? []
      : [{ message: 'No utilities assigned', step: STEP.details }]),
  ];
  const open = unfinished.length > 0 || Boolean(refused);
  return (
    <>
      {(open || checks.length > 0) && (
        <section
          ref={attention}
          className={styles.todo}
          tabIndex={-1}
          aria-label={open ? 'To finish' : 'To check'}
        >
          <h3 className={styles.groupTitle}>{open ? 'To finish' : 'To check'}</h3>
          <ul>
            {refused && (
              <li>
                <p role="alert">{refused}</p>
              </li>
            )}
            {[...unfinished, ...checks].map(({ message, step }) => (
              <li key={message}>
                <button type="button" onClick={() => onGo(step)} data-hue={STEP_LOOKS[step].hue}>
                  <i aria-hidden="true">
                    <Glyph name={STEP_LOOKS[step].icon} />
                  </i>
                  <span>{message}</span>
                  <small>{WIZARD_STEPS[step]}</small>
                  <Glyph name="next" />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className={styles.group}>
        <h3 className={styles.groupTitle}>Signers</h3>
        <ul className={styles.people} aria-label="Signers">
          {signers.map((signer) => (
            <li key={signer.id}>
              <span aria-hidden="true">
                <Avatar initials={initials(signer.name)} />
              </span>
              <span className={styles.personText}>
                <strong>
                  {signer.name}
                  {signer.you && ' (you)'}
                </strong>
                <span>
                  {signer.role}
                  {!signer.you && signer.email && ` · ${signer.email}`}
                </span>
              </span>
              <span className={styles.signerState}>
                {signer.problem ? (
                  <span className="badge warning">{signer.problem}</span>
                ) : (
                  <span className="badge success">Ready</span>
                )}
                {signer.landlord &&
                  signer.problem &&
                  (ownerEmail ? (
                    <button
                      type="button"
                      className={ws.textButton}
                      onClick={() => update({ lessorEmail: ownerEmail })}
                    >
                      Use {ownerEmail}
                    </button>
                  ) : (
                    <ChooseOwner
                      property={property}
                      owners={owners}
                      className={ws.textButton}
                      onChosen={onOwner}
                    />
                  ))}
                {!signer.landlord && signer.problem && (
                  <a className={ws.textButton} href={`/tenants/${signer.id}#login`}>
                    Open tenant
                  </a>
                )}
              </span>
            </li>
          ))}
        </ul>
      </section>

      {charges && <MoveInCharges draft={draft} today={charges} />}

      {leaseId && (
        <section className={styles.group}>
          <h3 className={styles.groupTitle}>Files</h3>
          <Files leaseId={leaseId} files={files} onChange={onFiles} />
        </section>
      )}
    </>
  );
}
