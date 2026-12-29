import { useEffect, useRef, useState, useTransition } from 'react';

/** How an entry ends, in words. */
export type Ending = {
  label: string;
  title: string;
  confirm: string;
  pending: string;
  done: string;
  failed: string;
};
const removal = (noun: string): Ending => ({
  label: 'Remove',
  title: `Remove this ${noun}?`,
  confirm: 'Remove',
  pending: 'Removing…',
  done: `${noun[0].toUpperCase()}${noun.slice(1)} removed`,
  failed: `The ${noun} could not be removed. Try again.`,
});

type Done = { saved: true };
export type SaveEntry<Problems, Saved = Done> = (
  id: string | null,
  data: FormData,
) => Promise<Saved | { problems: Problems; message?: string }>;

export type Remove = (id: string) => Promise<{ message?: string } | void>;

/** Something while it is written down, put right or removed. */
export function useEntry<Problems extends object, Saved extends object = Done>({
  noun,
  id,
  onSave,
  onRemove,
  ending = removal(noun),
  onSaved,
  onRemoved,
}: {
  /** What it is, in lower case: "loan". */
  noun: string;
  /** Null for a new one. */
  id: string | null;
  onSave: SaveEntry<Problems, Saved>;
  /** It is pending until that is done as well. */
  onSaved: (data: FormData, saved: Saved) => unknown;
  /** For something that can be removed again. It can say why this one can't. */
  onRemove?: Remove;
  /** When it isn't removed, but something else. */
  ending?: Ending;
  onRemoved?: (words: Ending) => void;
}) {
  const form = useRef<HTMLFormElement>(null);
  const [problems, setProblems] = useState<Partial<Problems>>({});
  const [message, setMessage] = useState('');
  const [asking, setAsking] = useState(false);
  const [pending, start] = useTransition();
  const busy = useRef(false);
  useEffect(() => {
    form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [problems]);
  return {
    form,
    problems,
    message,
    pending,
    /** What was wrong is said no more, because it is about something else by now. */
    forget: () => {
      setProblems({});
      setMessage('');
    },
    /** How it ends. */
    words: ending,
    /** Whether it is really to be removed. */
    asking,
    setAsking,
    save: (data: FormData) =>
      start(async () => {
        if (busy.current) return;
        busy.current = true;
        setMessage('');
        try {
          const saved = await onSave(id, data);
          if (!('problems' in saved)) await onSaved(data, saved);
          else {
            setProblems(saved.problems);
            setMessage(saved.message ?? '');
          }
        } catch {
          setMessage(`The ${noun} could not be saved. Try again.`);
        } finally {
          busy.current = false;
        }
      }),
    remove: () =>
      start(async () => {
        setMessage('');
        try {
          const refused = await onRemove?.(id!);
          if (!refused?.message) return onRemoved?.(ending);
          setMessage(refused.message);
        } catch {
          setMessage(ending.failed);
        }
        setAsking(false);
      }),
  };
}
