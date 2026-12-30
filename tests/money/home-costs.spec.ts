import { expect, test, type Page } from '@playwright/test';
import { connect } from '../../src/lib/db/connect';
import { monthKey } from '../../src/lib/ledger/core';
import { office, PASSWORD } from '../homes/office';
import { fits, seen, signInTo } from '../lease-create/editor';

/** What was spent on one home: written down beside it, found again, and moved to the building. */
const db = connect();
test.afterAll(() => db.$disconnect());

const beside = (page: Page, name: string) => page.getByRole('complementary', { name });
const list = (page: Page) => page.getByRole('table', { name: 'Expenses' });
/** As a person sees it, and as an accessibility check does. */
async function check(page: Page) {
  await seen(page);
  await fits(page);
}

for (const [width, height] of [
  [1440, 900],
  [390, 844],
])
  test.describe(`what a home costs at ${width}px`, () => {
    test.use({ viewport: { width, height } });

    test('is written down beside it, and moved to the building', async ({ page }) => {
      const { email, organizationId, propertyId, paid } = await office(db);
      await signInTo(page, `/properties?home=${paid.unitId}`, email, PASSWORD);
      const home = beside(page, 'Maple Court 2A');
      await home.getByRole('button', { name: 'Add cost' }).click();
      await expect(home.getByRole('heading', { name: 'New cost' })).toBeVisible();
      await home.getByRole('combobox', { name: 'Category' }).selectOption('Repairs');
      await home.getByRole('textbox', { name: 'Amount' }).fill('180');
      await home.getByRole('textbox', { name: /^Vendor/ }).fill('Keyline Services');
      await check(page);
      await home.getByRole('button', { name: 'Save cost' }).click();
      await expect(page.getByText('Cost added')).toBeVisible();
      const costs = home.locator('section').filter({ hasText: 'Costs' });
      await expect(costs).toHaveText('CostsAddThis year$180');
      await check(page);
      const saved = () =>
        db.expense.findFirstOrThrow({ where: { organizationId, vendor: 'Keyline Services' } });
      expect(await saved()).toMatchObject({ propertyId, unitId: paid.unitId });

      // Each cost is behind the sum, with what this home brought in.
      await costs.getByRole('link', { name: 'This year' }).click();
      await expect(page).toHaveURL(
        `/properties/${propertyId}/returns?unit=${paid.unitId}&period=YTD#expenses`,
      );
      const row = list(page).getByRole('row').filter({ hasText: 'Keyline Services' });
      await expect(row).toContainText('$180.00');
      await expect(page.getByRole('term').filter({ hasText: 'Own costs' })).toBeVisible();
      await expect(page.getByRole('term').filter({ hasText: 'Shared costs' })).toHaveCount(0);
      await check(page);

      // It was for the hall: all of the building shares it.
      await row.getByRole('button', { name: /^Edit Repairs/ }).click();
      const form = page.getByRole('dialog', { name: 'Edit expense' });
      await expect(form.getByLabel('Home')).toHaveValue(paid.unitId);
      await check(page);
      await form.getByLabel('Home').selectOption('Whole building');
      await form.getByRole('button', { name: 'Save' }).click();
      await expect(page.getByText('Expense saved')).toBeVisible();
      await expect(page.getByText('No expenses this period.')).toBeVisible();
      await expect(page.getByRole('term').filter({ hasText: 'Shared costs' })).toBeVisible();
      await expect(page.getByRole('term').filter({ hasText: 'Own costs' })).toHaveCount(0);
      expect(await saved()).toMatchObject({ propertyId, unitId: null });
      await page.getByRole('link', { name: 'Show', exact: true }).last().click();
      const month = monthKey(new Date());
      await expect(page).toHaveURL(
        `/properties/${propertyId}/returns?period=CUSTOM&from=${month}&to=${month}#expenses`,
      );
      await expect(row).toBeVisible();
      await expect(list(page).getByRole('columnheader', { name: 'Home' })).toHaveCount(0);

      // And back to a home, from the list of the building.
      await row.getByRole('button', { name: /^Edit Repairs/ }).click();
      await form.getByLabel('Home').selectOption('Unit 2B');
      await form.getByRole('button', { name: 'Save' }).click();
      await expect(form).toHaveCount(0);
      await expect(
        row.getByRole('button', { name: /^Edit Repairs, \$180\.00, .*, Unit 2B$/ }),
      ).toBeVisible();
      await check(page);

      await page.goto(`/properties?home=${propertyId}`);
      const building = beside(page, 'Maple Court · Whole building');
      await expect(building.locator('section').filter({ hasText: 'Costs' })).toHaveText(
        'CostsAddThis year$180',
      );
      await check(page);
    });

    test('is written down in Money, and repeats for this home alone', async ({ page }) => {
      const { email, organizationId, propertyId, vacant } = await office(db);
      await db.property.create({
        data: {
          ...{ organizationId, name: 'Elm House', type: 'SINGLE_UNIT' },
          ...{ street: '18 Elm St', city: 'Austin', state: 'TX', postalCode: '78701' },
        },
      });
      await signInTo(page, `/money?property=${propertyId}`, email, PASSWORD);
      const maple = beside(page, 'Maple Court');
      await maple.getByRole('button', { name: 'Add' }).first().click();
      await maple.getByRole('combobox', { name: 'Home' }).selectOption('Unit 1B');
      await maple.getByRole('combobox', { name: 'Category' }).selectOption('Utilities');
      await maple.getByRole('textbox', { name: 'Amount' }).fill('45');
      await maple.getByRole('textbox', { name: /^Vendor/ }).fill('City Water');
      await maple.getByRole('combobox', { name: 'Repeats' }).selectOption('Every month');
      await check(page);
      await maple.getByRole('button', { name: 'Save cost' }).click();
      await expect(page.getByText('Cost added')).toBeVisible();
      const repeats = maple.getByRole('button', { name: /\$45 a month/ });
      await expect(repeats).toContainText('Unit 1B · City Water · Next');
      await maple.getByRole('button', { name: /^Utilities/, expanded: false }).click();
      await expect(maple.getByRole('button', { name: /^City Water/ })).toContainText('Unit 1B');
      await check(page);
      const at = { organizationId, propertyId, unitId: vacant };
      expect(await db.expense.count({ where: at })).toBe(1);

      // In all homes the place says which one it is.
      await maple.getByRole('button', { name: 'Close' }).click();
      if (width < 900) await page.goto('/money?property=all');
      const all = beside(page, 'All homes');
      await expect(all.getByRole('button', { name: /^Maple Court 1B/ })).toContainText(
        'Utilities · City Water',
      );
      await all.getByRole('button', { name: /^Maple Court 1B/ }).click();
      await expect(all.getByRole('combobox', { name: 'Property' })).toHaveValue(propertyId);
      await all.getByRole('combobox', { name: 'Home' }).selectOption('Whole building');
      await check(page);
      await all.getByRole('button', { name: 'Save cost' }).click();
      await expect(page.getByText('Cost saved')).toBeVisible();
      await expect(all.getByRole('button', { name: /\$45 a month/ })).toContainText(
        /^Maple Court\$/,
      );
      expect(await db.repeatingCost.findFirstOrThrow({ where: { organizationId } })).toMatchObject({
        ...{ propertyId, unitId: null },
      });
      // What was entered so far stays with its home.
      expect(await db.expense.count({ where: at })).toBe(1);
    });
  });
