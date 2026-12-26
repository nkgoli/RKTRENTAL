import { useTransition } from 'react';
import { useToast } from '../ui';

/** What became of something small: done, or why not. */
export type Answer = { saved: true } | { message: string };
export type Act = (run: () => Promise<Answer>, done?: () => void) => void;

const FAILED = 'That didn’t work. Try again.';

/** Does something on the server and says what was refused. Either way the page is loaded again. */
export function useAct(reload: () => Promise<void> | void): [act: Act, pending: boolean] {
  const toast = useToast();
  const [pending, begin] = useTransition();
  const act: Act = (run, done) =>
    begin(async () => {
      try {
        const answer = await run();
        if ('message' in answer) toast.error(answer.message);
        else done?.();
        // Whatever was refused, somebody else has changed something.
        await reload();
      } catch {
        toast.error(FAILED);
      }
    });
  return [act, pending];
}
