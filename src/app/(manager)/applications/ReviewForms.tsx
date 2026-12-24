'use client';

import { useState } from 'react';
import { useFormStatus } from 'react-dom';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import styles from './applications.module.css';

const APPROVES = ['criteria-met', 'criteria-exception'];
const reasons = [
  { value: 'criteria-met', label: 'Meets written screening criteria' },
  { value: 'criteria-exception', label: 'Exception to the written criteria' },
  { value: 'credit-below-criteria', label: 'Credit score below written criteria' },
  { value: 'background-review', label: 'Background report requires review' },
  { value: 'eviction-review', label: 'Eviction report requires review' },
  { value: 'application-incomplete', label: 'Application information incomplete' },
];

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

function DecisionButtons({ reason, onDecline }: { reason: string; onDecline: () => void }) {
  const { pending } = useFormStatus();
  return (
    <div className={styles.decisionButtons}>
      <Button
        type="button"
        name="decision"
        value="DECLINED"
        variant="secondary"
        onClick={onDecline}
        disabled={pending || !reason || APPROVES.includes(reason)}
      >
        Decline
      </Button>
      <Button
        type="submit"
        name="decision"
        value="APPROVED"
        variant="primary"
        disabled={pending || !APPROVES.includes(reason)}
      >
        {pending ? 'Saving decision…' : 'Approve'}
      </Button>
    </div>
  );
}

export function ReviewDecisionForm({
  action,
  applicationId,
  propertyId,
  unitId,
}: {
  action: (data: FormData) => Promise<void>;
  applicationId: string;
  propertyId?: string;
  unitId?: string;
}) {
  const [reason, setReason] = useState('');
  const [confirmDecline, setConfirmDecline] = useState(false);
  return (
    <>
      <form action={action} className={styles.decisionForm}>
        <input type="hidden" name="applicationId" value={applicationId} />
        {propertyId && <input type="hidden" name="propertyId" value={propertyId} />}
        {unitId && <input type="hidden" name="unitId" value={unitId} />}
        <label className="field">
          <span className="field-label">Decision reason</span>
          <select
            name="reason"
            aria-label="Decision reason"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            required
          >
            <option value="" disabled>
              Select a written screening reason
            </option>
            {reasons.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
        <DecisionButtons reason={reason} onDecline={() => setConfirmDecline(true)} />
      </form>
      <ConfirmDialog
        open={confirmDecline}
        onClose={() => setConfirmDecline(false)}
        title="Decline this application?"
        description="Declines the application with the selected screening reason."
        confirmLabel="Decline application"
        action={action}
        fields={{ applicationId, propertyId, unitId, reason, decision: 'DECLINED' }}
      />
    </>
  );
}
