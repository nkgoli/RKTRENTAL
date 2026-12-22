import { readdirSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { requiredRoleForRoute, safeRedirectTarget } from '@/lib/auth/policy';
import { config } from '@/middleware';

/** Where every page of a group starts, as its folder says. */
const pages = (group: string) =>
  readdirSync(path.resolve(import.meta.dirname, `../../src/app/(${group})`), {
    withFileTypes: true,
  })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('_'))
    .map(({ name }) => `/${name}`);

it.each([
  ['manager', 'MANAGER', 'TENANT'],
  ['tenant', 'TENANT', 'MANAGER'],
] as const)(
  'keeps every %s page for them, and signing in leads back to it',
  (group, role, other) => {
    expect(pages(group)).not.toEqual([]);
    for (const page of pages(group)) {
      expect(config.matcher, page).toContain(`${page}/:path*`);
      expect(requiredRoleForRoute(`${page}/1`), page).toBe(role);
      expect(safeRedirectTarget(page, role), page).toBe(page);
      expect(safeRedirectTarget(page, other), page).not.toBe(page);
    }
  },
);
