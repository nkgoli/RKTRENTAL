import type { Side } from '@/lib/auth/person';
import type { Said } from '@/lib/messages/core';

/** Written by one person without a break: it needs one name and one time. */
export type Group = {
  key: string;
  side: Side;
  by: string;
  mine: boolean;
  said: Said[];
};
export type Day = { key: string; groups: Group[] };

const BREAK_MS = 5 * 60_000;

/** What was said, day by day. `dayKey` says which day a moment belongs to. */
export function daysOf(said: readonly Said[], dayKey: (at: string) => string): Day[] {
  const days: Day[] = [];
  for (const one of said) {
    const key = dayKey(one.at);
    let day = days.at(-1);
    if (day?.key !== key) days.push((day = { key, groups: [] }));
    const group = day.groups.at(-1);
    const last = group?.said.at(-1);
    if (
      group &&
      last &&
      group.side === one.side &&
      group.by === one.by &&
      group.mine === one.mine &&
      Date.parse(one.at) - Date.parse(last.at) < BREAK_MS
    )
      group.said.push(one);
    else
      day.groups.push({
        key: one.id,
        side: one.side,
        by: one.by,
        mine: one.mine,
        said: [one],
      });
  }
  return days;
}

/**
 * What is there of a conversation and what has just arrived of it, as one. Nothing in it ever changes.
 * Where something is missing between the two, only the later part is left.
 */
export function joined(known: readonly Said[], arrived: readonly Said[]): Said[] {
  if (!known.length || !arrived.length) return [...known, ...arrived];
  const ends = (part: readonly Said[]) => [part[0].number, part.at(-1)!.number];
  const [[from, to], [start, end]] = [ends(known), ends(arrived)];
  if (to < start - 1) return [...arrived];
  if (end < from - 1) return [...known];
  return [
    ...known.filter(({ number }) => number < start),
    ...arrived,
    ...known.filter(({ number }) => number > end),
  ];
}
