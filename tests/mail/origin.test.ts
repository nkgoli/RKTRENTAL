import { describe, expect, it } from 'vitest';
import { publicOrigin } from '@/lib/mail/origin';

const sandbox = { ROCKETRENTAL_SANDBOX: 'true' };
const configured = { ROCKETRENTAL_APP_URL: 'https://rentals.example' };

describe('the address links in emails start with', () => {
  it('is the one that is set, whatever a request claims', () => {
    for (const asked of ['https://attacker.example', 'http://localhost:3100', null])
      for (const env of [configured, { ...configured, ...sandbox }])
        expect(publicOrigin(asked, { env, signedIn: true })).toBe('https://rentals.example');
  });

  it('is the request’s own in a sandbox without one, as far as it can be trusted', () => {
    expect(publicOrigin('http://localhost:3100', { env: sandbox })).toBe('http://localhost:3100');
    // Anyone can ask for a reset from any address; only somebody signed in is believed.
    const preview = 'https://preview.example';
    expect(() => publicOrigin(preview, { env: sandbox })).toThrow();
    expect(publicOrigin(preview, { env: sandbox, signedIn: true })).toBe(preview);
    expect(publicOrigin('http://192.168.1.20:3000', { env: sandbox, signedIn: true })).toBe(
      'http://192.168.1.20:3000',
    );
  });

  it('is never guessed outside a sandbox', () => {
    expect(() => publicOrigin('https://rentals.example', { env: {}, signedIn: true })).toThrow();
    expect(() => publicOrigin(null, { env: sandbox })).toThrow();
  });

  it('is https, and nothing but an address', () => {
    const at = (url: string, more = {}) =>
      publicOrigin(null, { env: { ROCKETRENTAL_APP_URL: url, ...more } });
    expect(at('https://rentals.example/')).toBe('https://rentals.example');
    expect(at('http://localhost:3100', sandbox)).toBe('http://localhost:3100');
    for (const url of [
      'http://rentals.example',
      'http://localhost:3100',
      'https://rentals.example/app',
      'https://rentals.example/?a=1',
      'https://user:password@rentals.example',
      'javascript:alert(1)',
      'rentals.example',
    ])
      expect(() => at(url), url).toThrow();
  });
});
