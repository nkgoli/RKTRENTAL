'use client';

import { useId, useState } from 'react';
import { saveReportAction } from '@/app/(manager)/leasing/actions';
import { useEntry } from '../look/useEntry';
import { Alert, Button, Dialog } from '../ui';
import { ReportFields, type ReportFacts, type ReportProblems } from './ReportFields';

type Props = {
  application: string;
  facts: ReportFacts;
  /** They have agreed to no report yet. */
  asks: boolean;
  /** Where the applicant is shown with their report. */
  after: string;
};

/** Writes down a screening report that was made outside the app. */
export function AddReport(props: Props) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>
        Add report
      </Button>
      {open && <ReportDialog {...props} close={() => setOpen(false)} />}
    </>
  );
}

function ReportDialog({ application, facts, asks, after, close }: Props & { close: () => void }) {
  const id = useId();
  const { form, problems, message, pending, save } = useEntry<ReportProblems>({
    noun: 'report',
    id: null,
    onSave: (_, data) => saveReportAction(application, data),
    onSaved: () => window.location.assign(after),
  });
  return (
    <Dialog
      open
      onClose={close}
      title={`Report on ${facts.name}`}
      footer={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button type="submit" form={id} variant="primary" disabled={pending}>
            {pending ? 'Saving…' : 'Save report'}
          </Button>
        </>
      }
    >
      <form
        id={id}
        ref={form}
        className="form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          save(new FormData(event.currentTarget));
        }}
      >
        {message && <Alert tone="error">{message}</Alert>}
        <ReportFields facts={facts} asks={asks} problems={problems} />
      </form>
    </Dialog>
  );
}
