/** Where the first steps are. */
export const TODAY = '/dashboard';

/** Only the property directory and Today are admissible return destinations for a new property. */
export function directoryReturn(value?: string) {
  if (value === TODAY) return value;
  if (!value || (value !== '/properties' && !value.startsWith('/properties?')))
    return '/properties';
  const query = new URLSearchParams(value.split('?')[1]);
  const safe = new URLSearchParams();
  for (const key of ['q', 'filter', 'view']) {
    const v = query.get(key);
    if (v) safe.set(key, v);
  }
  return `/properties${safe.size ? `?${safe}` : ''}`;
}
