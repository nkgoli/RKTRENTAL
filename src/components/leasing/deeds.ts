'use client';

import { useState } from 'react';
import {
  answerOfferAction,
  answerQuestionAction,
  chooseAction,
  closeListingAction,
  remindOfferAction,
  removeQuestionAction,
  screenAction,
  writeLeaseAction,
  type Refused,
} from '@/app/(manager)/leasing/actions';
import type { Offer } from '@/lib/homes/types';
import type { SamePerson } from '@/lib/leasing/applicants';
import type { OfferMails } from '@/lib/leasing/offers';
import type { Applicant } from '@/lib/leasing/types';
import type { Question } from '@/lib/listings/questions';
import { useToast } from '../ui';

/** Which tenant an applicant is, by their application. */
export type Known = Record<string, string>;

/** Everything that takes a single press, from the list or from the panel. */
export function useDeeds(
  reload: () => Promise<void>,
  /** Asks whether an applicant is somebody who is a tenant already. */
  ask: (home: string, person: SamePerson, known: Known) => void,
) {
  const toast = useToast();
  /** Whom or what it is about, until it is done. */
  const [doing, setDoing] = useState('');
  const run = async <Done extends object>(
    about: string,
    act: () => Promise<Done | Refused>,
    then: (done: Done) => unknown,
  ) => {
    if (doing) return;
    setDoing(about);
    try {
      const answer = await act();
      if ('problems' in answer) {
        // Something has changed since the page was loaded.
        toast.error(answer.message ?? 'That could not be done. Try again.');
        await reload();
      } else await then(answer);
    } catch {
      toast.error('That could not be done. Try again.');
    } finally {
      setDoing('');
    }
  };
  const mailed = (what: 'Offer' | 'Reminder', { sent, test, problems }: OfferMails) => {
    if (sent.length) toast.success(`${what} ${test ? 'recorded, not sent' : 'sent'}`);
    // It stands without an email, too: they can be told in person.
    else if (what === 'Offer') toast.success(`Offer saved${problems.length ? ', not sent' : ''}`);
    for (const problem of problems) toast.error(problem);
  };
  const reopen = ({ id }: Question) => run(id, () => answerQuestionAction(id, false), reload);
  return {
    doing,
    choose: ({ id, chosen }: Applicant) => run(id, () => chooseAction(id, !chosen), reload),
    screen: ({ id }: Applicant) =>
      run(
        id,
        () => screenAction(id),
        () => {
          toast.success('Report ordered');
          return reload();
        },
      ),
    write: (home: string, known: Known = {}) =>
      run(
        home,
        () => writeLeaseAction(home, known),
        (answer) =>
          'href' in answer ? window.location.assign(answer.href) : ask(home, answer.ask, known),
      ),
    remind: ({ id }: Offer) =>
      run(
        id,
        () => remindOfferAction(id),
        ({ mails }) => {
          mailed('Reminder', mails);
          return reload();
        },
      ),
    answer: ({ id, answer: seen }: Offer, answer: Offer['answer']) =>
      run(id, () => answerOfferAction(id, answer, seen), reload),
    offered: (mails: OfferMails) => mailed('Offer', mails),
    withdrawn: ({ sent, test, problems }: OfferMails) => {
      const email = sent.length ? `, email ${test ? 'not sent' : 'sent'}` : '';
      toast.success(`Offer withdrawn${email}`);
      for (const problem of problems) toast.error(problem);
    },
    close: (home: string) =>
      run(
        home,
        () => closeListingAction(home),
        () => {
          toast.success('Listing closed');
          return reload();
        },
      ),
    /** Somebody has their answer. */
    settle: (question: Question) =>
      run(
        question.id,
        () => answerQuestionAction(question.id, true),
        () => {
          toast.success('Marked as answered', {
            label: 'Undo',
            onClick: () => reopen(question),
          });
          return reload();
        },
      ),
    /** Or not after all. */
    reopen,
    forget: ({ id }: Question) =>
      run(
        id,
        () => removeQuestionAction(id),
        () => {
          toast.success('Question removed');
          return reload();
        },
      ),
  };
}
export type Deeds = ReturnType<typeof useDeeds>;
