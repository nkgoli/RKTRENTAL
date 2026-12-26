import type { MaintenancePriority } from '@prisma/client';
import type { IconName } from '@/components/shell/Icons';

export {
  composeDescription,
  ENTRY_OPTIONS,
  parseDescription,
  type EntryChoice,
} from '@/lib/maintenance/description';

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

/** Said wherever somebody who doesn't live there now looks for the form. */
export const ONLY_WHILE = 'You can report repairs while your lease runs';

export const MAX_PHOTOS = 5;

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
