import type { ReminderAttemptStatus } from '@prisma/client';

const HOUR = 60 * 60_000;
/** Whoever got one in these hours is asked about before they get the next. */
const LATELY = 12 * HOUR;
/** The time that no more than MOST go out in. */
export const A_DAY = 24 * HOUR;
const MOST = 10;

/** It reached them, as far as anybody knows. In a sandbox it counts once it is recorded. */
export const ARRIVED: ReminderAttemptStatus[] = ['MOCK_RECORDED', 'ACCEPTED', 'DELIVERED'];
const UNDER_WAY: ReminderAttemptStatus[] = ['READY', 'SENDING'];
const NEVER_LEFT: ReminderAttemptStatus[] = ['FAILED', 'CANCELLED'];

export type SentReminder = {
  dispatchedAt: Date | null;
  attempts: { recipient: string; status: ReminderAttemptStatus }[];
};

/**
 * Why a reminder doesn't go out: the last one is still on its way, or there were too many. Unless
 * the sender has said "again", also because one of its readers got one lately, or may have.
 */
export function heldBackBy(
  /** What went out about one lease over one channel within a day. */
  sent: readonly SentReminder[],
  recipients: readonly string[],
  { now, again }: { now: Date; again: boolean },
) {
  if (sent.some(({ attempts }) => attempts.some(({ status }) => UNDER_WAY.includes(status))))
    return 'UNRESOLVED_DISPATCH';
  const left = sent.filter(({ attempts }) =>
    attempts.some(({ status }) => !NEVER_LEFT.includes(status)),
  );
  if (left.length >= MOST) return 'REMINDER_LIMIT';
  if (again) return null;
  const lately = now.getTime() - LATELY;
  const theirs = left
    .filter(({ dispatchedAt }) => dispatchedAt && dispatchedAt.getTime() > lately)
    .flatMap(({ attempts }) => attempts)
    .filter(({ recipient }) => recipients.includes(recipient))
    .map(({ status }) => status);
  if (theirs.some((status) => ARRIVED.includes(status))) return 'REMINDER_ALREADY_DISPATCHED';
  return theirs.includes('UNCERTAIN') ? 'REMINDER_UNCONFIRMED' : null;
}
