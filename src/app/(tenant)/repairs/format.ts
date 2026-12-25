import type { MaintenancePriority } from '@prisma/client';
import type { IconName } from '@/components/shell/Icons';

/** What a repair can be about. */
export const KINDS: { name: string; icon: IconName }[] = [
  { name: 'Water', icon: 'water' },
  { name: 'Heat', icon: 'heat' },
  { name: 'Power', icon: 'power' },
  { name: 'Appliance', icon: 'machine' },
  { name: 'Door or lock', icon: 'door' },
  { name: 'Other', icon: 'more' },
];

export const ROOMS = ['Kitchen', 'Bathroom', 'Bedroom', 'Outside'];

export const HOW_SOON: { value: MaintenancePriority; label: string }[] = [
  { value: 'LOW', label: 'No rush' },
  { value: 'NORMAL', label: 'This week' },
  { value: 'HIGH', label: 'Today' },
  { value: 'URGENT', label: 'Now' },
];

export const ENTRY_OPTIONS = {
  key: 'Vendor may enter with manager key',
  home: 'I need to be home — call first',
} as const;
export type EntryChoice = keyof typeof ENTRY_OPTIONS;

/** Said wherever somebody who doesn't live there now looks for the form. */
export const ONLY_WHILE = 'You can report repairs while your lease runs';

export const MAX_PHOTOS = 5;

/** Repairs have no columns for what, where and entry, so these head the description. */
export const composeDescription = (
  { category, where, entry }: { category: string; where?: string; entry: EntryChoice },
  text: string,
) =>
  [
    `Category: ${category}`,
    where && `Where: ${where}`,
    `Entry permission: ${ENTRY_OPTIONS[entry]}`,
    `\n${text}`,
  ]
    .filter(Boolean)
    .join('\n');

export function parseDescription(description: string | null) {
  const text = (description ?? '').replace(/\r\n/g, '\n');
  const match =
    /^Category:[ \t]*([^\n]*)\n(?:Where:[ \t]*([^\n]*)\n)?(?:Entry permission:[ \t]*([^\n]*)\n)?\n?([\s\S]*)$/.exec(
      text,
    );
  if (!match) return { category: null, where: null, entry: null, text };
  const [, category, where, entry, rest] = match;
  return {
    category: category.trim() || null,
    where: where?.trim() || null,
    entry: entry?.trim() || null,
    text: rest,
  };
}

const withoutPeriod = (text: string) => text.trim().replace(/\.$/, '');

/** What a repair is called: the first sentence of what they wrote about it. */
export function titleFrom(text: string) {
  const line = text.trim().split(/\r?\n/)[0] ?? '';
  const sentence = withoutPeriod(line.split(/(?<=[.!?])\s/)[0] ?? line);
  return sentence.length > 80 ? `${sentence.slice(0, 77).trimEnd()}…` : sentence;
}

/** Whether there is more to read than the title that was made of it. */
export const saysMore = (text: string, title: string) =>
  Boolean(text.trim()) && withoutPeriod(text) !== withoutPeriod(title);
