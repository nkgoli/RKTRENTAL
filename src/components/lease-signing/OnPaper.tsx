'use client';

import { useRouter } from 'next/navigation';
import { useId, useState, useTransition, type ReactNode } from 'react';
import {
  notSignedAction,
  signedOnPaperAction,
  takeBackAction,
} from '@/app/(manager)/leases/paper-actions';
import { MoreMenu } from '@/components/look/Panel';
import { useEntry } from '@/components/look/useEntry';
import { Alert, Button, ConfirmDialog, Dialog, Field, Input, useToast } from '@/components/ui';
import { LeaseFiles, sendFiles, type LeaseFile } from '@/components/upload/LeaseFiles';
import { listText } from '@/lib/lease-create/format';
import { localToday } from '@/lib/local-day';
import styles from './signing.module.css';

/** What is said of a lease that was signed by hand: that it was, when, or only its copy. */
type About = 'signed' | 'day' | 'copy';
const TITLES: Record<About, string> = {
  signed: 'Signed on paper',
  day: 'Signing date',
  copy: 'Upload a copy',
};

function PaperDialog({
  leaseId,
  about,
  day = '',
  open,
  sent = false,
  onClose,
  onSaved,
}: {
  leaseId: string;
  about: About;
  /** When it was signed, as far as that is known. */
  day?: string;
  open: boolean;
  /** A copy is out for signature. */
  sent?: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const id = useId();
  const toast = useToast();
  const [files, choose] = useState<LeaseFile[]>([]);
  /** The lease says it is signed, so only its files are left to save. */
  const [marked, setMarked] = useState(false);
  const { form, problems, message, pending, save } = useEntry<
    Partial<Record<string, string>>,
    { saved: true; files: LeaseFile[] }
  >({
    noun: 'lease',
    id: null,
    onSave: async (_, data) => {
      if (about === 'copy' && !files.length) return { problems: { files: 'Choose a file.' } };
      if (about !== 'copy' && !marked) {
        const saved = await signedOnPaperAction(leaseId, data);
        if ('problems' in saved) return saved;
        setMarked(true);
      }
      return { saved: true, files: (await sendFiles(leaseId, files)).files };
    },
    onSaved: (_, saved) => {
      // What went up stays there. The rest can be tried again.
      if (saved.files.some(({ sent: up }) => !up)) return choose(saved.files);
      choose([]);
      setMarked(false);
      toast.success('Lease saved');
      onSaved();
    },
  });
  const close = () => {
    if (pending) return;
    choose([]);
    setMarked(false);
    // The lease was saved, and a file wasn't.
    if (marked) onSaved();
    else onClose();
  };
  return (
    <Dialog
      open={open}
      onClose={close}
      title={TITLES[about]}
      size="sm"
      description={sent ? 'The signing link stops working.' : undefined}
      footer={
        <>
          <Button type="button" variant="secondary" onClick={close} disabled={pending}>
            {marked ? 'Close' : 'Cancel'}
          </Button>
          <Button
            type="submit"
            form={id}
            variant="primary"
            disabled={pending}
            aria-busy={pending || undefined}
          >
            {pending ? 'Saving…' : 'Save'}
          </Button>
        </>
      }
    >
      {open && (
        <form
          ref={form}
          id={id}
          className="form"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            save(new FormData(event.currentTarget));
          }}
        >
          {message && <Alert tone="error">{message}</Alert>}
          {about !== 'day' && <LeaseFiles files={files} choose={choose} error={problems.files} />}
          {about !== 'copy' && !marked && (
            <Field label="Signed on" optional error={problems.signedOn}>
              <Input name="signedOn" type="date" defaultValue={day} max={localToday()} />
            </Field>
          )}
        </form>
      )}
    </Dialog>
  );
}

/** Says of a lease that was started here that it was signed by hand. */
export function SignedOnPaper({
  leaseId,
  className = 'btn btn-secondary',
  onSaved,
}: {
  leaseId: string;
  className?: string;
  /** Shows the page again when left out. */
  onSaved?: () => void;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)}>
        {TITLES.signed}
      </button>
      <PaperDialog
        leaseId={leaseId}
        about="signed"
        open={open}
        onClose={() => setOpen(false)}
        onSaved={() => {
          setOpen(false);
          if (onSaved) onSaved();
          else router.refresh();
        }}
      />
    </>
  );
}

/** Adds the copy of a lease that is signed. */
export function UploadCopy({
  leaseId,
  className = 'btn btn-secondary btn-sm',
}: {
  leaseId: string;
  className?: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)}>
        {TITLES.copy}
      </button>
      <PaperDialog
        leaseId={leaseId}
        about="copy"
        open={open}
        onClose={() => setOpen(false)}
        onSaved={() => {
          setOpen(false);
          router.refresh();
        }}
      />
    </>
  );
}

/** The lease as a PDF with a line for every signature. */
export const PrintLease = ({
  leaseId,
  className = 'btn btn-secondary',
}: {
  leaseId: string;
  className?: string;
}) => (
  <a
    className={className}
    href={`/leases/${leaseId}/print`}
    target="_blank"
    rel="noreferrer"
    aria-label="Print lease (opens in a new tab)"
  >
    Print
  </a>
);

/** What else can be said of a lease's signatures, or taken back. */
export function SignaturesMenu({
  leaseId,
  state,
  signedOn,
  signed,
  written,
  printable,
}: {
  leaseId: string;
  /** Its copy is out for signature, or it was signed by hand. */
  state: 'sent' | 'paper';
  /** "2026-12-03", where the day is known. */
  signedOn: string | null;
  /** Who has signed online so far. */
  signed: string[];
  /** It was written here, so it could be sent instead. */
  written: boolean;
  printable: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState<About | 'back' | 'unsigned' | null>(null);
  const [problem, setProblem] = useState('');
  const [pending, start] = useTransition();
  const show = (what: NonNullable<typeof open>) => {
    setProblem('');
    setOpen(what);
  };
  const change = (run: () => ReturnType<typeof takeBackAction>, done: string) =>
    start(async () => {
      setProblem('');
      try {
        const result = await run();
        if ('problems' in result) return setProblem(result.message ?? 'That did not work.');
        toast.success(done);
        setOpen(null);
        router.refresh();
      } catch {
        setProblem('The lease could not be saved. Try again.');
      }
    });
  const items: [string, () => void][] =
    state === 'sent'
      ? [
          ['Signed on paper', () => show('signed')],
          ['Take back', () => show('back')],
        ]
      : [
          ['Add a file', () => show('copy')],
          ['Signing date', () => show('day')],
          ...(written ? [['Not signed', () => show('unsigned')] as [string, () => void]] : []),
        ];
  const about = open === 'back' || open === 'unsigned' ? null : open;
  const ask = (
    what: 'back' | 'unsigned',
    words: { title: string; description: ReactNode; confirm: string },
    confirm: () => void,
  ) => (
    <ConfirmDialog
      open={open === what}
      onClose={() => pending || setOpen(null)}
      title={words.title}
      description={words.description}
      confirmLabel={words.confirm}
      tone="primary"
      pending={pending}
      onConfirm={confirm}
    >
      {problem && <Alert tone="error">{problem}</Alert>}
    </ConfirmDialog>
  );
  return (
    <>
      <MoreMenu label="More about the signatures" className={styles.menu}>
        {items.map(([label, run]) => (
          <li key={label}>
            <button type="button" onClick={run}>
              {label}
            </button>
          </li>
        ))}
        {printable && (
          <li>
            <PrintLease leaseId={leaseId} className="" />
          </li>
        )}
      </MoreMenu>
      <PaperDialog
        // Another title is another dialog.
        key={about ?? ''}
        leaseId={leaseId}
        about={about ?? 'copy'}
        day={signedOn ?? ''}
        open={about !== null}
        sent={state === 'sent'}
        onClose={() => setOpen(null)}
        onSaved={() => {
          setOpen(null);
          router.refresh();
        }}
      />
      {state === 'sent' &&
        ask(
          'back',
          {
            title: 'Take this lease back?',
            description: [
              'Nobody can sign it until you send it again.',
              signed.length > 0 && `${listText(signed)} will have to sign again.`,
            ]
              .filter(Boolean)
              .join(' '),
            confirm: 'Take back',
          },
          () => change(() => takeBackAction(leaseId), 'Lease taken back'),
        )}
      {state === 'paper' &&
        written &&
        ask(
          'unsigned',
          {
            title: 'Mark as not signed?',
            description: 'It can be changed and sent for signature then. Its files stay.',
            confirm: 'Not signed',
          },
          () => change(() => notSignedAction(leaseId), 'Lease saved'),
        )}
    </>
  );
}
