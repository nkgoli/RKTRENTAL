'use client';

import { useEffect, useState } from 'react';
import { OwedToday } from '@/app/(manager)/leases/OwedToday';
import { SendAgain } from '@/app/(manager)/leases/Signatures';
import { extraChoicesAction, type SaveExtraResult } from '@/app/(manager)/payments/actions';
import type { ExtraChoices } from '@/lib/leases/extras';
import type { ExtraProblems } from '@/lib/ledger/payment-input';

type Owed = { before: number; after: number };

/** What is charged with the rent of a lease, while it is written down, put right or removed. */
export function useExtra(leaseId: string | null) {
  const [loaded, setLoaded] = useState<{ of: string; choices: ExtraChoices | null } | null>(null);
  // It is saved once somebody has seen what it does to the money that is owed.
  const [question, setQuestion] = useState<Owed | null>(null);
  useEffect(() => {
    if (!leaseId) return;
    let isOpen = true;
    const show = (choices: ExtraChoices | null) => {
      if (isOpen) setLoaded({ of: leaseId, choices });
    };
    extraChoicesAction(leaseId).then(show, () => show(null));
    return () => {
      isOpen = false;
    };
  }, [leaseId]);
  const here = loaded && loaded.of === leaseId ? loaded : null;
  return {
    choices: here?.choices ?? null,
    loading: Boolean(leaseId) && !here,
    failed: here ? !here.choices : false,
    question,
    /** It says something else by now, so that is asked anew. */
    forget: () => setQuestion(null),
    save: async (
      run: (data: FormData) => Promise<SaveExtraResult>,
      data: FormData,
    ): Promise<{ saved: true } | { problems: ExtraProblems; message?: string }> => {
      if (question) data.set('confirmed', 'yes');
      const answer = await run(data);
      if (!('owed' in answer)) return answer;
      setQuestion(answer.owed);
      return { problems: {} };
    },
  };
}

/** What comes of saving it. */
export const ExtraNotes = ({ choices, question }: ReturnType<typeof useExtra>) => (
  <>
    {choices?.sent && <SendAgain />}
    {question && <OwedToday owed={[question]} />}
  </>
);
