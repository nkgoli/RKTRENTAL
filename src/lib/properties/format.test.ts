import { expect, it } from 'vitest';
import { addressLine } from './format';

const home = { street: '12 Oak St', city: 'San Marcos', state: 'TX', postalCode: '78666' };

it('does not repeat the street of a home that goes by it', () => {
  const city = 'San\u00a0Marcos\u00a0TX\u00a078666';
  expect(addressLine({ ...home, name: 'Oak Terrace' })).toBe(`12 Oak St, ${city}`);
  expect(addressLine({ ...home, name: '12 Oak St' })).toBe(city);
});
