import type { EntryKind } from './entry';

/** The list with a cost or other income of this day: that of its property, or of one home. */
export function entryHref(
  kind: EntryKind,
  { propertyId, unitId, day }: { propertyId: string; unitId?: string | null; day: string },
  now = new Date(),
): string {
  const month = day.slice(0, 7);
  const query = new URLSearchParams({
    ...(unitId && { unit: unitId }),
    ...(kind === 'income' && { list: kind }),
    // The usual range also lists what is still to come.
    ...(new Date(day) > now ? {} : { period: 'CUSTOM', from: month, to: month }),
  });
  return `/properties/${propertyId}/returns${query.size ? `?${query}` : ''}#${ANCHOR[kind]}`;
}

/** What its list is called in an address. */
export const ANCHOR: Record<EntryKind, string> = { cost: 'expenses', income: 'income' };
