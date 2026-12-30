'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { sendLetterAction } from '@/app/(manager)/leasing/actions';
import type { Company } from '@/lib/company/core';
import { mailText, signedBy } from '@/lib/mail/layout';
import type { MailStatus } from '@/lib/mail/status';
import { declineMail, type Letter as Written } from '@/lib/screening/letter';
import { MailNote } from '../mail/MailNote';
import { Button, Dialog, useToast } from '../ui';
import { copyText } from '../ui/copy';
import styles from './decline.module.css';
import { Letter } from './Letter';

const FAILED = 'That didn’t work. Try again.';

/** The letter of somebody who was declined, and what became of it. */
export function Declined({
  applicationId,
  email,
  letter,
  sender,
  mail,
}: {
  applicationId: string;
  /** Where they are emailed. */
  email: string | null;
  letter: Written;
  sender: Company;
  /** Null when it was never emailed there. */
  mail: MailStatus | null;
}) {
  const [open, setOpen] = useState(false);
  const toast = useToast();
  const router = useRouter();
  const [sending, start] = useTransition();
  const content = signedBy(declineMail(letter), sender);
  const copy = async () => {
    if (await copyText(`${content.subject}\n\n${mailText(content)}`))
      toast.success('Letter copied');
    else toast.error('The letter could not be copied.');
  };
  const send = () =>
    start(async () => {
      try {
        const answer = await sendLetterAction(applicationId);
        if ('problems' in answer) toast.error(answer.message ?? FAILED);
        else {
          const { sent, test, problems } = answer.mails;
          if (sent.length) toast.success(test ? 'Letter recorded, not sent' : 'Letter sent');
          for (const problem of problems) toast.error(problem);
        }
        router.refresh();
      } catch {
        toast.error(FAILED);
      }
    });
  // One that left isn't sent a second time.
  const left = mail && mail.state !== 'failed';
  return (
    <div className={styles.told}>
      {mail && <MailNote mail={mail} name={letter.to} />}
      <Button size="sm" onClick={() => setOpen(true)}>
        Letter
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={`Letter to ${letter.to}`}
        footer={
          <>
            <Button onClick={copy}>Copy</Button>
            {email && !left && (
              <Button variant="primary" disabled={sending} onClick={send}>
                {sending ? 'Sending…' : 'Email'}
              </Button>
            )}
          </>
        }
      >
        <Letter content={content} />
      </Dialog>
    </div>
  );
}
