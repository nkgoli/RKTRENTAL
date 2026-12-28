import { dateFormat } from '@/lib/date-format';

const usd = (digits: number) =>
  new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
const whole = usd(0);
const exact = usd(2);

/** "$1,850", and "$1,912.50" where there are cents. */
export const formatMoney = (value: number | null | undefined) =>
  value == null ? '—' : (Math.round(value * 100) % 100 ? exact : whole).format(value);
/** Without the cents, for figures that are worked out and not owed. */
export const formatDollars = (value: number | null | undefined) =>
  value == null ? '—' : whole.format(value);

const day = dateFormat({ month: 'short', day: 'numeric', year: 'numeric' });
export const formatDate = (date: Date | null | undefined) => (date ? day(date) : '—');
export const formatMonth = dateFormat({ month: 'short', year: 'numeric' });
/** "Mar 1, 2026 – Dec 31, 2026" may wrap after its dash, but not within a day. */
export const wholeDays = (text: string) => text.replace(/ (?=[\d–])/g, '\u00a0');

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

type Address = { street: string; city: string; state: string; postalCode: string };
const cityOf = (p: Address) => `${p.city} ${p.state} ${p.postalCode}`;
export const formatAddress = (p: Address) => `${p.street}, ${cityOf(p)}`;
/**
 * The same under a home's name, where it may only wrap in front of the city. A home that goes by
 * its street address has said that already.
 */
export const addressLine = (p: Address & { name: string }) =>
  `${p.name === p.street ? '' : `${p.street}, `}${cityOf(p).replace(/ /g, '\u00a0')}`;

export const propertyTypeLabel = (type: string) =>
  type === 'MULTI_UNIT' ? 'Multi-unit building' : 'Single-unit home';

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');
}

/** "Unit 3A", but "Townhome 1" and "Suite B" already say what they are. */
export const unitName = (number: string): string =>
  /^[a-z]{3,}/i.test(number.trim()) ? number.trim() : `Unit ${number.trim()}`;

export function unitLabel(
  property: { name: string },
  unit: { number: string; isImplicit: boolean },
) {
  return unit.isImplicit ? property.name : `${property.name} · ${unitName(unit.number)}`;
}

export function bedBath(u: { bedrooms: number | null; bathrooms: number | null }): string {
  if (u.bedrooms == null && u.bathrooms == null) return 'Details not set';
  return `${u.bedrooms ?? '—'} bd / ${u.bathrooms ?? '—'} ba`;
}
