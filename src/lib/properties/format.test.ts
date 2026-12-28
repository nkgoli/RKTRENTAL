import { expect, it } from 'vitest';
import { addressLine, formatDollars, formatMoney } from './format';

const home = { street: '12 Oak St', city: 'San Marcos', state: 'TX', postalCode: '78666' };

it('names the cents of what somebody pays, and leaves them out of figures', () => {
  // Rents that were added up are a hair off, and still whole.
  const amounts = [1850, 1912.5, 92.55, 0.05, 0, -12.5, 0.1 + 0.2, 3701.0000000000005, null];
  expect(amounts.map(formatMoney)).toEqual([
    ...['$1,850', '$1,912.50', '$92.55', '$0.05', '$0', '-$12.50', '$0.30', '$3,701', '—'],
  ]);
  expect([1850, 1912.5, 92.45, null].map(formatDollars)).toEqual(['$1,850', '$1,913', '$92', '—']);
});

it('does not repeat the street of a home that goes by it', () => {
  const city = 'San\u00a0Marcos\u00a0TX\u00a078666';
  expect(addressLine({ ...home, name: 'Oak Terrace' })).toBe(`12 Oak St, ${city}`);
  expect(addressLine({ ...home, name: '12 Oak St' })).toBe(city);
});
