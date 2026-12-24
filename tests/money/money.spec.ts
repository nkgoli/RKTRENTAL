import { PrismaClient } from '@prisma/client';
import { expect, test, type Page } from '@playwright/test';
import { addMonths, monthKey } from '../../src/lib/ledger/core';
import { office, PASSWORD } from '../homes/office';
import { fits, seen, signInTo } from '../lease-create/builder';

/** What is left of the rent, and the costs and loans that are written down beside it. */
const db = new PrismaClient();
test.afterAll(() => db.$disconnect());

const beside = (page: Page, name: string) => page.getByRole('complementary', { name });
const bars = (page: Page) => page.getByRole('list', { name: 'All homes' });
const row = (page: Page, name: string) => page.getByRole('row', { name: new RegExp(`^${name}`) });
/** As a person sees it, and as an accessibility check does. */
async function check(page: Page) {
  await seen(page);
  await fits(page);
}
/** Maple Court, where two of three tenants have paid $1,850 this month, and a house. */
async function start() {
  const landlord = await office(db);
  const house = await db.property.create({
    data: {
      organizationId: landlord.organizationId,
      name: 'Elm House',
      type: 'SINGLE_UNIT',
      street: '18 Elm St',
      city: 'Austin',
      state: 'TX',
      postalCode: '78701',
      purchasePrice: '300000',
      downPayment: '75000',
      loanAmount: '225000',
    },
  });
  return { ...landlord, house: house.id };
}

for (const [width, height] of [
  [1440, 900],
  [390, 844],
])
  test.describe(`money at ${width}px`, () => {
    test.use({ viewport: { width, height } });
    const named = (month: string) =>
      new Intl.DateTimeFormat('en-US', {
        month: width < 900 ? 'short' : 'long',
        year: 'numeric',
        timeZone: 'UTC',
      }).format(new Date(`${month}-01T00:00:00Z`));
    const shown = (page: Page) => page.getByRole('heading', { level: 1 });

    test('a cost is written down, found, put right and removed', async ({ page }) => {
      const { email, propertyId, organizationId } = await start();
      const month = monthKey(new Date());
      await signInTo(page, '/money', email, PASSWORD);
      await expect(shown(page)).toHaveText(named(month), { useInnerText: true });
      await expect(bars(page)).toHaveText('Rent$3,700Costs$0Loans$0Left$3,700');
      await check(page);

      await row(page, 'Maple Court').getByRole('link').click();
      await expect(page).toHaveURL(new RegExp(`/money\\?property=${propertyId}$`));
      const maple = beside(page, 'Maple Court');
      await expect(maple.getByText('$3,700 left')).toBeVisible();
      await check(page);

      await maple.getByRole('button', { name: 'Add' }).first().click();
      await maple.getByRole('button', { name: 'Save cost' }).click();
      await expect(maple.getByText('Choose a category.')).toBeVisible();
      await maple.getByRole('combobox', { name: 'Category' }).selectOption('Utilities');
      await maple.getByRole('textbox', { name: 'Amount' }).fill('242.10');
      await maple.getByRole('textbox', { name: /^Vendor/ }).fill('City Water');
      await check(page);
      await maple.getByRole('button', { name: 'Save cost' }).click();
      await expect(page.getByText('Cost added')).toBeVisible();
      await expect(maple.getByText('$3,458 left')).toBeVisible();
      const saved = { organizationId, vendor: 'City Water' };
      expect(await db.expense.findFirstOrThrow({ where: saved })).toMatchObject({
        propertyId,
        category: 'UTILITIES',
      });

      // Each cost is behind its sum, and opens where it can be changed.
      await maple.getByRole('button', { name: /^Utilities/ }).click();
      await maple.getByRole('button', { name: /^City Water/ }).click();
      await expect(maple.getByRole('textbox', { name: 'Amount' })).toHaveValue('242.10');
      await maple.getByRole('textbox', { name: 'Amount' }).fill('200');
      await maple.getByRole('button', { name: 'Save cost' }).click();
      await expect(page.getByText('Cost saved')).toBeVisible();
      await expect(maple.getByText('$3,500 left')).toBeVisible();
      await expect(maple.getByRole('button', { name: /^City Water.*\$200/ })).toBeVisible();
      await check(page);
      await maple.getByRole('button', { name: /^City Water/ }).click();
      await maple.getByRole('button', { name: 'Remove' }).click();
      const sure = page.getByRole('dialog', { name: 'Remove this cost?' });
      await expect(sure).toContainText('$200.00');
      await check(page);
      await sure.getByRole('button', { name: 'Remove' }).click();
      await expect(page.getByText('Cost removed')).toBeVisible();
      await expect(maple.getByText('$3,700 left')).toBeVisible();
      expect(await db.expense.count({ where: saved })).toBe(0);
      await page.goBack();
      await expect(maple).toHaveCount(0);
      await expect(page).toHaveURL(/\/money$/);
    });

    test('a loan counts in every month since its first payment', async ({ page }) => {
      const { email, house } = await start();
      const month = monthKey(new Date());
      await signInTo(page, `/money?property=${house}`, email, PASSWORD);
      const elm = beside(page, 'Elm House');
      await expect(elm.getByText('$0 left')).toBeVisible();
      await elm.getByRole('button', { name: 'Add' }).last().click();
      await elm.getByRole('textbox', { name: 'Monthly payment' }).fill('850');
      await elm.getByRole('textbox', { name: /^Lender/ }).fill('Lone Oak Bank');
      await elm.getByLabel('First payment').fill(`${addMonths(month, -2)}-01`);
      await check(page);
      await elm.getByRole('button', { name: 'Save loan' }).click();
      await expect(page.getByText('Loan added')).toBeVisible();
      await expect(
        elm.getByRole('button', { name: /^Lone Oak Bank.*\$850 a month/ }),
      ).toBeVisible();
      await expect(elm.getByText('−$850 left')).toBeVisible();
      await check(page);

      await elm.getByRole('button', { name: 'Close' }).click();
      await expect(bars(page)).toHaveText('Rent$3,700Costs$0Loans−$850Left$2,850');
      await page.getByRole('button', { name: 'Earlier month' }).click();
      await expect(shown(page)).toHaveText(named(addMonths(month, -1)), { useInnerText: true });
      await expect(page).toHaveURL(new RegExp(`\\?when=${addMonths(month, -1)}$`));
      await page.reload();
      await expect(shown(page)).toHaveText(named(addMonths(month, -1)), { useInnerText: true });
      await page.getByRole('button', { name: 'Year' }).click();
      await expect(page).toHaveURL(new RegExp(`\\?when=${addMonths(month, -1).slice(0, 4)}$`));
      await check(page);
    });

    test('a cost is added from anywhere, also for another month', async ({ page }) => {
      const { email, propertyId } = await start();
      const month = monthKey(new Date());
      const before = addMonths(month, -1);
      await signInTo(page, '/tenants', email, PASSWORD);
      const add = async () => {
        await page.getByRole('button', { name: 'Add', exact: true }).first().click();
        await page.getByRole('link', { name: 'Cost', exact: true }).click();
      };
      await add();
      await expect(page).toHaveURL(/\/money\?property=all$/);
      const all = beside(page, 'All homes');
      await all.getByRole('combobox', { name: 'Property' }).selectOption('Maple Court');
      await all.getByRole('combobox', { name: 'Category' }).selectOption('Insurance');
      await all.getByRole('textbox', { name: 'Amount' }).fill('1,200');
      await all.getByLabel('Date').fill(`${before}-15`);
      await check(page);
      await all.getByRole('button', { name: 'Save cost' }).click();
      await page.getByRole('button', { name: 'Show', exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`\\?property=all&when=${before}$`));
      await expect(all.getByRole('button', { name: 'Insurance $1,200' })).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page).not.toHaveURL(/property=/);

      // Here it opens beside the table without loading the page again.
      await page.evaluate(() => Object.assign(window, { same: true }));
      await add();
      await expect(all.getByRole('heading', { name: 'New cost' })).toBeVisible();
      expect(await page.evaluate(() => 'same' in window)).toBe(true);
      await page.goto(`/money?property=${propertyId}&when=${before}`);
      await expect(
        beside(page, 'Maple Court').getByRole('button', { name: /^Insurance/ }),
      ).toBeVisible();
    });
  });
