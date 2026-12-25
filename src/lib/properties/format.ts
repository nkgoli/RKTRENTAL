import { dateFormat } from '@/lib/date-format';

const usd = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 0,
});

export const formatMoney = (value: number | null | undefined) =>
  value == null ? '—' : usd.format(value);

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
