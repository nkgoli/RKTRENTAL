import { PrismaClient } from '@prisma/client';
import { expect, test, type Page } from '@playwright/test';
import { editor, fits, signInTo } from '../lease-create/editor';
import { days } from '../support/sample-lease';
import { needsThrowawayDatabase } from '../throwaway-database';

/**
 * The lists of leases, all of them and those of one property or home. One home here has a lease that
 * ends soon, a draft and 22 past leases, and the other none.
 */
const db = new PrismaClient();
const property = 'lease-lists-property';
const unit = 'lease-lists-unit';
const emptyUnit = 'lease-lists-empty-unit';
const current = 'lease-lists-current';
const draft = 'lease-lists-draft';
const tenant = 'Nia Lists';
const PAST = 22;

async function remove() {
  const lease = { unit: { propertyId: property } };
  await db.charge.deleteMany({ where: { lease } });
  await db.leaseEvent.deleteMany({ where: { lease } });
  await db.lease.deleteMany({ where: lease });
  await db.property.deleteMany({ where: { id: property } });
  await db.tenant.deleteMany({ where: { id: 'lease-lists-tenant' } });
}

test.beforeAll(async () => {
  needsThrowawayDatabase();
  await remove();
  const organizationId = 'seed-rocket-rental';
  await db.tenant.create({ data: { id: 'lease-lists-tenant', organizationId, name: tenant } });
  await db.property.create({
    data: {
      id: property,
      organizationId,
      name: 'Lists Terrace',
      type: 'MULTI_UNIT',
      street: '5 Lists Way',
      city: 'Austin',
      state: 'TX',
      postalCode: '78701',
      units: {
        create: [
          { id: unit, number: '1', status: 'OCCUPIED' },
          { id: emptyUnit, number: '2' },
        ],
      },
    },
  });
  const year = (last: number) => ({ startDate: days.first(last - 11), endDate: days.last(last) });
  const leases = [
    { id: current, status: 'ACTIVE' as const, eSignStatus: 'SIGNED' as const, ...year(1) },
    { id: draft, status: 'DRAFT' as const, ...year(13) },
    ...Array.from({ length: PAST }, (_, index) => ({
      id: `lease-lists-past-${index + 1}`,
      status: 'ENDED' as const,
      ...year(-11 - 12 * index),
    })),
  ];
  for (const lease of leases)
    await db.lease.create({
      data: {
        ...lease,
        organizationId,
        unitId: unit,
        monthlyRent: 1200,
        deposit: 1200,
        tenants: { create: { tenantId: 'lease-lists-tenant', isPrimary: true } },
      },
    });
});
test.afterAll(async () => {
  await remove();
  await db.$disconnect();
});

const rows = (page: Page) => page.locator('tbody tr');

for (const width of [1440, 390]) {
  test.describe(`${width}px lists of leases`, () => {
    test.use({ viewport: { width, height: width === 390 ? 844 : 1000 } });
    // On a phone the whole row is the link, and takes the place of the buttons in it.
    const phone = width === 390;
    const goOn = phone ? tenant : 'Continue setup';

    test('all leases are searched and paged', async ({ page }) => {
      await signInTo(page, '/leases');
      await expect(
        page.getByRole('heading', { name: 'Lease portfolio', exact: true }),
      ).toBeVisible();
      await fits(page);
      const tabs = page.getByRole('navigation', { name: 'Sections' });
      await tabs.getByRole('link', { name: /^Drafts/ }).click();
      const setup = rows(page).filter({ hasText: tenant }).getByRole('link', { name: goOn });
      await expect(setup).toHaveAttribute('href', `/leases/new?draft=${draft}`);

      await tabs.getByRole('link', { name: /^Ended/ }).click();
      await expect(rows(page)).toHaveCount(10);
      const search = page.getByRole('searchbox', { name: 'Search leases' });
      await search.fill('nia lists');
      await search.press('Enter');
      const pages = page.getByRole('navigation', { name: 'Pagination' });
      await expect(pages).toContainText(`1–10 of ${PAST}`);
      await pages.getByRole('link', { name: /Next/ }).click();
      await expect(pages).toContainText(`11–20 of ${PAST}`);
      await expect(rows(page).filter({ hasText: tenant })).toHaveCount(10);
      await pages.getByRole('link', { name: /Next/ }).click();
      await expect(rows(page)).toHaveCount(PAST - 20);
      await fits(page);

      await search.fill('nobody by this name');
      await search.press('Enter');
      await expect(page.getByRole('heading', { name: 'No leases match this view' })).toBeVisible();
      await fits(page);
      await page.getByRole('link', { name: 'Clear search' }).first().click();
      await expect(page).toHaveURL(/\/leases\?tab=ended$/);
      await expect(rows(page)).toHaveCount(10);
    });

    test('a home’s lease is opened and renewed from its list', async ({ page }) => {
      const scope = `propertyId=${property}&unitId=${unit}`;
      await signInTo(page, `/leases?${scope}`);
      await expect(rows(page)).toHaveCount(1);
      const open = rows(page).getByRole('link', { name: tenant, exact: true });
      const renew = rows(page).getByRole('link', { name: 'Renew', exact: true });
      await open.focus();
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('Tab');
      await expect(open).toBeFocused();
      // The whole row is the link, and shows the focus.
      const outline = await rows(page).evaluate((row) => getComputedStyle(row).outlineStyle);
      expect(outline).not.toBe('none');
      if (!phone) {
        await page.keyboard.press('Tab');
        await expect(renew).toBeFocused();
        await page.keyboard.press('Shift+Tab');
      }
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(new RegExp(`/leases/${current}\\?${scope}$`));
      if (phone) return;

      await page.goto(`/leases?${scope}`);
      await expect(renew).toHaveAttribute(
        'href',
        `/leases/new?${scope}&property=${property}&unit=${unit}&renew=${current}`,
      );
      await renew.click();
      await expect(editor(page)).toContainText('The current lease ends');
    });

    test('a property and a home show current, draft and past leases', async ({ page }) => {
      await signInTo(page, `/properties/${property}/leases`);
      const list = (name: string) => page.getByRole('region', { name: `${name} leases` });
      for (const [name, count] of [
        ['Current', 1],
        ['Drafts', 1],
        ['Past', PAST],
      ] as const)
        await expect(list(name).getByRole('heading')).toHaveText(`${name} ${count}`);
      await fits(page);
      await list('Current').getByRole('link', { name: tenant, exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`/leases/${current}\\?propertyId=${property}$`));

      await page.goto(`/properties/${property}/leases?unit=${unit}`);
      await expect(list('Past').getByRole('listitem')).toHaveCount(20);
      await fits(page);
      await list('Past').getByRole('link', { name: /Next/ }).click();
      await expect(list('Past').getByRole('listitem')).toHaveCount(PAST - 20);
      const setup = list('Drafts').getByRole('link', { name: goOn });
      await expect(setup).toHaveAttribute(
        'href',
        `/leases/new?propertyId=${property}&unitId=${unit}&property=${property}&unit=${unit}&draft=${draft}`,
      );
      await setup.click();
      await expect(editor(page)).toBeVisible();
    });

    test('a home without leases offers to set one up', async ({ page }) => {
      await signInTo(page, `/leases?unitId=${emptyUnit}`);
      await expect(page.getByRole('heading', { name: 'No active leases yet' })).toBeVisible();
      await fits(page);
      await page.goto(`/properties/${property}/leases?unit=${emptyUnit}`);
      await expect(page.getByText('No leases yet', { exact: true })).toBeVisible();
      await fits(page);
      await page.getByRole('link', { name: 'Set up lease', exact: true }).click();
      await expect(editor(page)).toBeVisible();
    });
  });
}
