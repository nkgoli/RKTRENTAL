import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import nextRouterFix from '../../scripts/next-router-fix.mjs';

const require = createRequire(import.meta.url);

// What it does is tested in the browser: tests/properties/card-navigation.spec.ts and
// tests/returns/expenses.spec.ts.
describe('the router the browser gets', () => {
  it.each([
    'layout-router.js',
    'router-reducer/reducers/server-patch-reducer.js',
    'router-reducer/reducers/navigate-reducer.js',
  ])('stops the build when %s changes, so the fix is looked at again', (file) => {
    const shipped = readFileSync(require.resolve(`next/dist/client/components/${file}`), 'utf8');
    const fixed = nextRouterFix(shipped);
    expect(fixed).not.toBe(shipped);
    expect(() => nextRouterFix(fixed)).toThrow('The router of Next.js has changed');
  });
});
