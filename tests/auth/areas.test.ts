import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AREAS,
  accessText,
  areasOf,
  leads,
  may,
  mayOpen,
  onTeam,
  opensTo,
  runsAll,
  TEAM_ROUTES,
  type Area,
} from '@/lib/auth/areas';
import { buildLeaseAccessWhere, isClosedTo, roleHome } from '@/lib/auth/policy';

const mocks = vi.hoisted(() => ({ session: vi.fn() }));
vi.mock('@/lib/auth/server-session', () => ({ getSession: mocks.session }));
vi.mock('@/lib/db/client', () => ({ db: {} }));
vi.mock('next/navigation', () => ({
  redirect: (to: string): never => {
    throw new Error(`redirect ${to}`);
  },
}));
import { requireArea, requireManagerRole, requireRole, requireTeam } from '@/lib/auth/access';

const manager = { role: 'MANAGER' };
const helper = (...areas: string[]) => ({ role: 'HELPER', areas });
const outsiders = [
  { role: 'TENANT' },
  { role: 'OWNER' },
  { role: 'TENANT', areas: [...AREAS] },
  helper(),
  helper('OWNERS'),
  { role: 'HELPER', areas: null },
];

describe('what somebody on the team works on', () => {
  it('is everything for whoever runs the company, and what a helper was given', () => {
    expect(areasOf(manager)).toEqual(['REPAIRS', 'LEASING', 'MONEY']);
    // Always in the same order, and nothing the app doesn't know.
    expect(areasOf(helper('MONEY', 'REPAIRS', 'KEYS'))).toEqual(['REPAIRS', 'MONEY']);
    for (const who of outsiders) expect(areasOf(who), JSON.stringify(who)).toEqual([]);
  });

  it('decides who is on the team, and who may do what', () => {
    expect([manager, helper('REPAIRS')].map(onTeam)).toEqual([true, true]);
    expect([manager, helper(...AREAS)].map(runsAll)).toEqual([true, false]);
    expect(may(helper('REPAIRS'), 'MONEY')).toBe(false);
    expect(may(helper('REPAIRS'), 'MONEY', 'REPAIRS')).toBe(true);
    expect(may(manager, 'MONEY')).toBe(true);
    for (const who of [null, undefined, ...outsiders])
      expect([onTeam(who), runsAll(who), may(who, ...AREAS)], JSON.stringify(who)).toEqual([
        false,
        false,
        false,
      ]);
  });

  it('is said in words', () => {
    expect(accessText('ALL')).toBe('Everything');
    expect(accessText(['REPAIRS', 'MONEY'])).toBe('Repairs, Money');
  });
});

describe('whose a page is', () => {
  it.each<[string, ReturnType<typeof opensTo>]>([
    ['/dashboard', 'team'],
    ['/properties?home=1&form=payment', 'team'],
    ['/properties/maple', 'team'],
    ['/properties/maple/units/2a', 'team'],
    ['/properties/new', 'managers'],
    ['/properties/maple/edit#rent', 'managers'],
    ['/properties/maple/returns', ['MONEY']],
    ['/leases/1', ['LEASING']],
    ['/leases/new?draft=1', ['LEASING']],
    ['/leases/1/ledger', ['MONEY']],
    ['/leases/1/condition?at=MOVE_IN', 'team'],
    ['/payments', ['MONEY']],
    ['/payments/settings', 'managers'],
    ['/notifications', ['MONEY']],
    ['/notifications/automatic', 'managers'],
    ['/sandbox/mail/1', 'managers'],
    ['/properties-old', null],
    ['/pay', null],
    ['/', null],
    ['https://example.com/payments', null],
  ])('%s is for %j', (href, opens) => {
    expect(opensTo(href)).toEqual(opens);
  });

  it('decides which links somebody sees', () => {
    const books = helper('MONEY');
    expect(
      ['/money', '/leases/1/ledger', '/dashboard'].map((href) => mayOpen(books, href)),
    ).toEqual([true, true, true]);
    expect(['/leases/1', '/team', '/pay'].map((href) => mayOpen(books, href))).toEqual([
      false,
      false,
      false,
    ]);
    // A phone number, a file, or a place on the same page is nobody's page.
    for (const href of ['tel:5125550100', '/api/files/1/preview', '#login', '/sign-out'])
      expect(leads(books, href), href).toBe(true);
    expect(leads(books, '/leases/1')).toBe(false);
    for (const href of TEAM_ROUTES) {
      expect(mayOpen(manager, href), href).toBe(true);
      for (const who of outsiders) expect(mayOpen(who, href), href).toBe(false);
    }
  });

  it('is told before a helper is sent to one that would turn them away', () => {
    expect(isClosedTo(helper('REPAIRS'), '/payments?month=2026-12')).toBe(true);
    expect(isClosedTo(helper('REPAIRS'), '/maintenance?open=1')).toBe(false);
    expect(isClosedTo(helper('REPAIRS'), '/accounts')).toBe(false);
    expect(isClosedTo(manager, '/team')).toBe(false);
    expect(roleHome('HELPER')).toBe('/dashboard');
  });

  it('counts for a lease and its papers too', () => {
    const at = (who: { role: string; areas?: Area[] }) =>
      buildLeaseAccessWhere(
        { organizationId: 'org', ...who } as Parameters<typeof buildLeaseAccessWhere>[0],
        'lease',
      );
    const whole = { id: 'lease', organizationId: 'org' };
    expect(at({ role: 'MANAGER' })).toEqual(whole);
    expect(at({ role: 'HELPER', areas: ['LEASING'] })).toEqual(whole);
    expect(at({ role: 'HELPER', areas: ['REPAIRS', 'MONEY'] })).toBeNull();
  });
});

describe('a guard', () => {
  beforeEach(() => mocks.session.mockReset());
  const away = 'redirect /dashboard?notice=role';

  it('lets a helper in where one of the areas is theirs, and nowhere else', async () => {
    const session = { ...helper('LEASING'), organizationId: 'org' };
    mocks.session.mockResolvedValue(session);
    expect(await requireTeam()).toBe(session);
    expect(await requireArea('LEASING')).toBe(session);
    expect(await requireArea('MONEY', 'LEASING')).toBe(session);
    expect(await requireRole('MANAGER', 'HELPER')).toBe(session);
    await expect(requireArea('MONEY')).rejects.toThrow(away);
    await expect(requireManagerRole()).rejects.toThrow(away);
  });

  it('lets whoever runs the company in everywhere, and nobody without a session', async () => {
    mocks.session.mockResolvedValue({ role: 'MANAGER' });
    for (const guard of [requireTeam, requireManagerRole, () => requireArea('MONEY')])
      expect(await guard()).toEqual({ role: 'MANAGER' });
    mocks.session.mockResolvedValue(null);
    for (const guard of [requireTeam, requireManagerRole, () => requireArea('MONEY')])
      await expect(guard()).rejects.toThrow('redirect /sign-in');
  });
});

/** Every page and every address of the team that answers by itself, with whom its guard lets in. */
const root = path.resolve(import.meta.dirname, '../../src/app/(manager)');
const found = readdirSync(root, { recursive: true, encoding: 'utf8' })
  .filter((file) => ['page.tsx', 'route.ts'].includes(path.basename(file)))
  .map((file) => {
    const parts = path.dirname(file).split(path.sep);
    const text = readFileSync(path.join(root, file), 'utf8');
    const guards = [
      ...(/requireManagerRole\(\)/.test(text) ? ['managers'] : []),
      ...(/requireTeam\(\)|!onTeam\(/.test(text) ? ['team'] : []),
      ...[...text.matchAll(/requireArea\(([^)]*)\)/g)].map(([, areas]) =>
        areas.split(', ').map((area) => area.slice(1, -1)),
      ),
    ];
    return {
      file,
      address: `/${parts.map((part) => (part.startsWith('[') ? 'one' : part)).join('/')}`,
      guards,
    };
  });
/** They only hand a form on to an action, and the action has the guard. */
const HANDS_ON = ['leases/[id]/documents/rename/route.ts', 'maintenance/form/route.ts'];

describe('the pages themselves', () => {
  it('are all there', () => {
    expect(found.length).toBeGreaterThan(40);
    expect(found.filter(({ file }) => HANDS_ON.includes(file))).toHaveLength(HANDS_ON.length);
  });

  it.each(found.filter(({ file }) => !HANDS_ON.includes(file)))(
    'let in who may open $address',
    ({ address, guards }) => {
      expect(guards).toEqual([opensTo(address)]);
    },
  );
});
