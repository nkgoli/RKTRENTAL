import { dispatchReminder } from '@/app/(manager)/notifications/actions';
import { ASKED, errorMessage, NOT_SENT, type Preview } from './model';

/** A reviewed reminder on its way. One key goes out once, however often it is tried. */
export type Operation = { previewId: string; key: string };

export type Answer =
  /** What became of it, person by person. */
  | { sent: Preview }
  /** Nothing went out: whether it should all the same is for the sender to say. */
  | { asked: string }
  /** Nothing went out. `stale`: what was reviewed is no longer true. */
  | { refused: string; stale: boolean }
  /** Nobody knows yet. The same operation once more tells, or sends it. */
  | { unanswered: string };

/** Sends what was reviewed. `again`: also to somebody who got one a few hours ago, or may have. */
export async function sendReminder({ previewId, key }: Operation, again: boolean): Promise<Answer> {
  const answer = await dispatchReminder(previewId, key, again).catch(() => null);
  if (answer?.ok) {
    const sending = answer.value.attempts?.some(({ status }) =>
      ['READY', 'SENDING'].includes(status),
    );
    return sending ? { unanswered: errorMessage('UNRESOLVED_DISPATCH') } : { sent: answer.value };
  }
  const code = answer?.error ?? '';
  if (ASKED.includes(code)) return { asked: errorMessage(code) };
  if (NOT_SENT.includes(code))
    return { refused: errorMessage(code), stale: code === 'STALE_PREVIEW' };
  return {
    unanswered: ['AUTH_REQUIRED', 'MANAGER_REQUIRED'].includes(code)
      ? errorMessage(code)
      : 'No answer. Try again, it won’t go out twice.',
  };
}
