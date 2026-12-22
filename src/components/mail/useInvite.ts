'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { useToast } from '@/components/ui';
import { mailProblem, type InviteResult } from '@/lib/mail/status';

/** Sends somebody their invite, says what became of it and shows the page again. */
export function useInvite(name: string) {
  const router = useRouter();
  const toast = useToast();
  const [message, setMessage] = useState('');
  const [pending, start] = useTransition();
  const invite = (send: () => Promise<InviteResult>, done?: () => void) =>
    start(async () => {
      setMessage('');
      try {
        const { mail, message: refused } = await send();
        const problem = mail && mailProblem(mail, name);
        if (!mail) setMessage(refused ?? 'The invite could not be sent.');
        else if (problem) toast.error(problem);
        else toast.success(mail.state === 'kept' ? 'Sandbox email ready to view' : 'Invite sent');
        router.refresh();
      } catch {
        setMessage('The invite could not be sent. Try again.');
      } finally {
        done?.();
      }
    });
  return { invite, pending, message };
}
