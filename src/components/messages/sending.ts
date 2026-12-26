import { useCallback, useState } from 'react';
import { newId } from '@/lib/new-id';
import { prepared } from '../look/photo';

/** A file that goes with a message. */
export type Chosen = {
  key: string;
  name: string;
  size: number;
  photo: boolean;
  /** As it is sent: a camera's photo is made smaller first. */
  ready: Promise<File>;
};
/** What somebody is writing. */
export type Draft = { text: string; files: Chosen[] };
const NOTHING: Draft = { text: '', files: [] };
export const isEmpty = ({ text, files }: Draft) => !text.trim() && !files.length;

/** What is being written, to everybody it is being written to. It stays until the page is left. */
export function useDrafts() {
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  /** What the photos look like, by the keys of the files. */
  const [tiles, setTiles] = useState<Record<string, string>>({});
  const change = useCallback(
    (to: string, how: (draft: Draft) => Draft) =>
      setDrafts((all) => ({ ...all, [to]: how(all[to] ?? NOTHING) })),
    [],
  );
  const choose = useCallback(
    (files: readonly File[]): Chosen[] =>
      files.map((file) => {
        const key = newId();
        const photo = file.type.startsWith('image/');
        const smaller = async () => {
          const { large, tile } = await prepared(file);
          if (tile) setTiles((all) => ({ ...all, [key]: tile }));
          if (large === file) return file;
          return new File([large], file.name.replace(/(\.\w+)?$/, '.jpg'), { type: large.type });
        };
        const ready = photo ? smaller() : Promise.resolve(file);
        return { key, name: file.name, size: file.size, photo, ready };
      }),
    [],
  );
  return {
    draft: (to: string) => drafts[to] ?? NOTHING,
    tiles,
    change,
    choose,
    clear: useCallback((to: string) => change(to, () => NOTHING), [change]),
  };
}
export type Drafts = ReturnType<typeof useDrafts>;

/** Its id, or why it wasn't taken: null when nobody knows, and it can be tried again. */
export async function post(
  to: { with: string } | { building: string },
  { key, text, files }: Draft & { key: string },
): Promise<{ id: string } | { error: string | null }> {
  const body = new FormData();
  for (const [name, value] of Object.entries({ ...to, key, text })) body.set(name, value);
  try {
    for (const file of await Promise.all(files.map(({ ready }) => ready)))
      body.append('file', file, file.name);
    const answer = await fetch('/api/messages', { method: 'POST', body });
    if (answer.status >= 500) return { error: null };
    return (await answer.json()) as { id: string } | { error: string };
  } catch {
    return { error: null };
  }
}
