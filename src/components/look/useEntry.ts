import { useEffect, useRef, useState, useTransition } from 'react';

type Done = { saved: true };
export type SaveEntry<Problems, Saved = Done> = (
  id: string | null,
  data: FormData,
) => Promise<Saved | { problems: Problems; message?: string }>;

/** Something while it is written down, put right or removed. */
export function useEntry<Problems extends object, Saved extends object = Done>({
  noun,
  id,
  onSave,
  onRemove,
  onSaved,
  onRemoved,
}: {
  /** What it is, in lower case: "loan". */
  noun: string;
  /** Null for a new one. */
  id: string | null;
  onSave: SaveEntry<Problems, Saved>;
  onSaved: (data: FormData, saved: Saved) => void;
  /** For something that can be removed again. */
  onRemove?: (id: string) => Promise<void>;
  onRemoved?: () => void;
}) {
  const form = useRef<HTMLFormElement>(null);
  const [problems, setProblems] = useState<Partial<Problems>>({});
  const [message, setMessage] = useState('');
  const [asking, setAsking] = useState(false);
  const [pending, start] = useTransition();
  useEffect(() => {
    form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [problems]);
  return {
    form,
    problems,
    message,
    pending,
    /** Whether it is really to be removed. */
    asking,
    setAsking,
    save: (data: FormData) =>
      start(async () => {
        setMessage('');
        try {
          const saved = await onSave(id, data);
          if (!('problems' in saved)) return onSaved(data, saved);
          setProblems(saved.problems);
          setMessage(saved.message ?? '');
        } catch {
          setMessage(`The ${noun} could not be saved. Try again.`);
        }
      }),
    remove: () =>
      start(async () => {
        setMessage('');
        try {
          await onRemove?.(id!);
          return onRemoved?.();
        } catch {
          setMessage(`The ${noun} could not be removed. Try again.`);
        }
        setAsking(false);
      }),
  };
}
