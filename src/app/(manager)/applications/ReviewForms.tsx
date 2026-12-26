'use client';

import { useRouter } from 'next/navigation';
import { useFormStatus } from 'react-dom';
import { useDecline } from '@/components/applications/DeclineDialog';
import { Button } from '@/components/ui/Button';
import styles from './applications.module.css';

export function ScreeningSubmit({
  disabled,
  again,
  describedBy,
}: {
  disabled: boolean;
  again: boolean;
  /** Id of the line that explains why screening is unavailable. */
  describedBy?: string;
}) {
  const { pending } = useFormStatus();
  return (
    <Button
      type="submit"
      variant="secondary"
      size="sm"
      disabled={disabled || pending}
      aria-describedby={describedBy}
    >
      {pending ? 'Requesting screening…' : again ? 'Run screening again' : 'Run screening'}
    </Button>
  );
}

function ApproveSubmit({ ready }: { ready: boolean }) {
  const { pending } = useFormStatus();
  return (
    <Button
      type="submit"
      variant="primary"
      disabled={pending || !ready}
      aria-describedby={ready ? undefined : 'decision-help'}
    >
      {pending ? 'Approving…' : 'Approve'}
    </Button>
  );
}

/** Yes or no. A yes needs a report, a no doesn't. */
export function DecisionForm({
  approve,
  applicationId,
  propertyId,
  unitId,
  ready,
  after,
}: {
  approve: (data: FormData) => Promise<void>;
  applicationId: string;
  propertyId?: string;
  unitId?: string;
  ready: boolean;
  /** Where the applicant is shown, whatever the list is filtered by. */
  after: string;
}) {
  const router = useRouter();
  const { declining, decline, dialog } = useDecline({
    reload: () => {
      router.replace(after, { scroll: false });
      router.refresh();
    },
  });
  return (
    <>
      <div className={styles.decision}>
        <div>
          <h3>Decision</h3>
          {!ready && (
            <p className={styles.decisionHelp} id="decision-help">
              Approving needs a complete report and current consent.
            </p>
          )}
        </div>
        <form action={approve} className={styles.decisionButtons}>
          <input type="hidden" name="applicationId" value={applicationId} />
          {propertyId && <input type="hidden" name="propertyId" value={propertyId} />}
          {unitId && <input type="hidden" name="unitId" value={unitId} />}
          <Button disabled={declining.length > 0} onClick={() => decline([applicationId])}>
            Decline
          </Button>
          <ApproveSubmit ready={ready} />
        </form>
      </div>
      {dialog}
    </>
  );
}
