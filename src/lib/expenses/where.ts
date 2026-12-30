/** The list with a cost of this day: that of its property, or of one home. */
export function costHref(
  { propertyId, unitId, day }: { propertyId: string; unitId?: string | null; day: string },
  now = new Date(),
): string {
  const month = day.slice(0, 7);
  const query = new URLSearchParams({
    ...(unitId && { unit: unitId }),
    // The usual range also lists what is still to come.
    ...(new Date(day) > now ? {} : { period: 'CUSTOM', from: month, to: month }),
  });
  return `/properties/${propertyId}/returns${query.size ? `?${query}` : ''}#expenses`;
}
