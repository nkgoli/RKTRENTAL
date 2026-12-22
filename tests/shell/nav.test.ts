import { describe, expect, it } from 'vitest';
import { activeMobileTab, findManagerItem, isItemActive, managerNav } from '@/components/shell/nav';

describe('tenant navigation is applicant-led', () => {
  it('points the Tenants shortcut at Applications instead of manual creation', () => {
    expect(findManagerItem('/tenants')?.item.actions).toEqual([
      { label: 'Review applications', href: '/applications', primary: true, icon: 'arrow-right' },
    ]);
  });

  it('exposes no standalone add-tenant link anywhere in the shell', () => {
    const actions = managerNav.flatMap((g) => g.items).flatMap((i) => i.actions ?? []);
    expect(
      actions.filter((a) => /add tenant|\/tenants\?add/i.test(`${a.label} ${a.href}`)),
    ).toEqual([]);
  });
});

describe('owners belong to People', () => {
  it('keeps People current in the menu and in the tab bar', () => {
    const shown = managerNav.flatMap((g) => g.items).filter((item) => !item.hidden);
    const current = shown.filter((item) => isItemActive('/owners', item));
    expect(current.map((item) => item.label)).toEqual(['People']);
    expect(activeMobileTab('/owners')).toBe('/tenants');
    expect(shown.some((item) => item.href === '/owners')).toBe(false);
  });

  it('heads the page and offers to add one', () => {
    expect(findManagerItem('/owners')?.item).toMatchObject({
      title: 'People',
      actions: [{ label: 'Add owner', href: '/owners?add=1', primary: true, icon: 'plus' }],
    });
  });

  it('leaves the tabs of every other page as they were', () => {
    for (const [page, tab] of [
      ['/dashboard', '/dashboard'],
      ['/properties/maple/edit', '/properties'],
      ['/tenants/alex', '/tenants'],
      ['/payments', '/payments'],
      ['/leases', '/more'],
      ['/returns', '/more'],
      ['/more', '/more'],
    ])
      expect(activeMobileTab(page), page).toBe(tab);
  });
});
