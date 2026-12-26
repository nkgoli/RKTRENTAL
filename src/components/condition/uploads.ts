import { useEffect, useRef, useState } from 'react';
import { prepared } from '../look/photo';

/** So many are sent beside each other. */
const AT_ONCE = 2;

/** A photo that was chosen and isn't part of the report yet. */
export type Waiting = {
  key: string;
  roomId: string;
  /** What it looks like, once that is known. */
  tile: string | null;
  /** The id of its file, once that is kept. */
  id: string | null;
  failed: boolean;
};

/** The id of its file, or why there is none: `null` when it can be tried again. */
async function send(
  roomId: string,
  photo: Blob,
): Promise<{ id: string } | { error: string | null }> {
  const body = new FormData();
  body.set('room', roomId);
  body.set('file', photo, 'photo.jpg');
  try {
    const answer = await fetch('/api/condition', { method: 'POST', body });
    if (answer.status >= 500) return { error: null };
    return (await answer.json()) as { id: string } | { error: string };
  } catch {
    return { error: null };
  }
}

/** Sends photos while somebody goes on to the next room. */
export function useUploads({
  refused,
  done,
}: {
  refused: (message: string) => void;
  /** All that could be sent has arrived. */
  done: () => Promise<void>;
}) {
  const [waiting, setWaiting] = useState<Waiting[]>([]);
  /** What those that were sent from here look like: nobody has to wait for them to come back. */
  const [tiles, setTiles] = useState<Record<string, string>>({});
  const photos = useRef(new Map<string, { roomId: string; photo: File }>());
  const queue = useRef<string[]>([]);
  const running = useRef(0);
  const count = useRef(0);

  const change = (key: string, data: Partial<Waiting>) =>
    setWaiting((all) => all.map((one) => (one.key === key ? { ...one, ...data } : one)));
  const drop = (key: string) => {
    photos.current.delete(key);
    setWaiting((all) => all.filter((one) => one.key !== key));
  };
  const next = async (key: string) => {
    running.current++;
    const { roomId, photo } = photos.current.get(key)!;
    const { large, tile } = await prepared(photo);
    if (tile) change(key, { tile });
    const answer = await send(roomId, large);
    if ('id' in answer) {
      photos.current.delete(key);
      if (tile) setTiles((all) => ({ ...all, [answer.id]: tile }));
      change(key, { id: answer.id });
    } else if (answer.error) {
      refused(answer.error);
      drop(key);
    } else {
      change(key, { failed: true });
    }
    running.current--;
    if (queue.current.length) return start();
    if (running.current) return;
    await done();
    setWaiting((all) => all.filter(({ id }) => !id));
  };
  const start = () => {
    while (running.current < AT_ONCE && queue.current.length) void next(queue.current.shift()!);
  };

  // Whoever leaves now would lose them.
  const busy = waiting.some(({ id, failed }) => !id && !failed);
  useEffect(() => {
    if (!busy) return;
    const ask = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, [busy]);

  return {
    waiting,
    tiles,
    busy,
    add: (roomId: string, files: File[]) => {
      const added = files.map((photo): Waiting => {
        const key = String(++count.current);
        photos.current.set(key, { roomId, photo });
        queue.current.push(key);
        return { key, roomId, tile: null, id: null, failed: false };
      });
      setWaiting((all) => [...all, ...added]);
      start();
    },
    again: (key: string) => {
      change(key, { failed: false });
      queue.current.push(key);
      start();
    },
    drop,
  };
}
