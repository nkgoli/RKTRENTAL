const inside = (value: unknown, key: string) =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)[key]
    : undefined;
/** What a lease, or the template it was made from, has in one of its blanks. */
const filledIn = (from: unknown, key: string): string => {
  const value = inside(inside(from, 'values'), key);
  return typeof value === 'string' ? value.trim() : '';
};

/** The landlord as a finished lease names them. Leases that were brought in may not say. */
export function landlordIn(termsSnapshot: unknown): { name: string; address: string } {
  const lease = inside(termsSnapshot, 'context');
  return { name: filledIn(lease, 'landlord_name'), address: filledIn(lease, 'landlord_address') };
}

/** How long a finished lease gives the landlord for the deposit, in its own words, if it says so. */
export function depositPeriodIn(termsSnapshot: unknown): string | null {
  const key = 'deposit_return_period';
  const period =
    filledIn(inside(termsSnapshot, 'context'), key) ||
    filledIn(inside(termsSnapshot, 'template'), key);
  const items = inside(termsSnapshot, 'items');
  const says =
    Array.isArray(items) && items.some((item) => String(inside(item, 'body')).includes(period));
  return period && says ? period : null;
}
