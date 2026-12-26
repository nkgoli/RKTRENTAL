/** The landlord as a finished lease names them. Leases that were brought in may not say. */
export function landlordIn(termsSnapshot: unknown): { name: string; address: string } {
  const inside = (value: unknown, key: string) =>
    value !== null && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)[key]
      : undefined;
  const values = inside(inside(termsSnapshot, 'context'), 'values');
  const text = (key: string) => {
    const value = inside(values, key);
    return typeof value === 'string' ? value.trim() : '';
  };
  return { name: text('landlord_name'), address: text('landlord_address') };
}
