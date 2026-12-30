import { expect, test, type Page } from '@playwright/test';
import { connect } from '../../src/lib/db/connect';
import { addMonths, monthKey } from '../../src/lib/ledger/core';
import { office, PASSWORD } from '../homes/office';
import { fits, seen, signInTo } from '../lease-create/editor';

/** What comes in besides the rent: written down, put right, coming back, and removed. */
const db = connect();
test.afterAll(() => db.$disconnect());

const beside = (page: Page, name: string) => page.getByRole('complementary', { name });
const bars = (page: Page) => page.getByRole('list', { name: 'All homes' });
const list = (page: Page) => page.getByRole('table', { name: 'Other income' });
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
      ...{ organizationId: landlord.organizationId, name: 'Elm House', type: 'SINGLE_UNIT' },
      ...{ street: '18 Elm St', city: 'Austin', state: 'TX', postalCode: '78701' },
    },
  });
  return { ...landlord, house: house.id };
}

for (const [width, height] of [
  [1440, 900],
  [390, 844],
])
  test.describe(`other income at ${width}px`, () => {
    test.use({ viewport: { width, height } });

    test('is written down in Money, put right and removed', async ({ page }) => {
      const { email, organizationId, propertyId, vacant } = await start();
      const month = monthKey(new Date());
      await signInTo(page, '/money', email, PASSWORD);
      // Nothing is said about it before there is any.
      await expect(bars(page)).toHaveText('Rent$3,700Costs$0Loans$0Left$3,700');
      await page.getByRole('button', { name: 'Add', exact: true }).click();
      await check(page);
      await page.getByRole('link', { name: 'Other income' }).click();
      const all = beside(page, 'All homes');
      await expect(all.getByRole('heading', { name: 'New income' })).toBeVisible();
      await all.getByRole('button', { name: 'Save income' }).click();
      await expect(all.getByText('Choose a category.')).toBeVisible();
      await all.getByRole('combobox', { name: 'Property' }).selectOption('Maple Court');
      await all.getByRole('combobox', { name: 'Category' }).selectOption('Laundry');
      await all.getByRole('textbox', { name: 'Amount' }).fill('60.50');
      await all.getByRole('textbox', { name: /^Paid by/ }).fill('Coin-Op Laundry');
      await check(page);
      await all.getByRole('button', { name: 'Save income' }).click();
      await expect(page.getByText('Income added')).toBeVisible();
      const saved = { organizationId, payer: 'Coin-Op Laundry' };
      expect(await db.otherIncome.findFirstOrThrow({ where: saved })).toMatchObject({
        ...{ propertyId, unitId: null, category: 'LAUNDRY' },
      });
      await page.goto('/money');
      await expect(bars(page)).toHaveText('Rent$3,700Other$61Costs$0Loans$0Left$3,761');
      await check(page);

      // It is with its property, behind the sum of its kind.
      await page.goto(`/money?property=${propertyId}`);
      const maple = beside(page, 'Maple Court');
      await expect(maple.getByText('$3,761 left')).toBeVisible();
      await maple.getByRole('button', { name: /^Laundry/, expanded: false }).click();
      await maple.getByRole('button', { name: /^Coin-Op Laundry/ }).click();
      await expect(maple.getByRole('heading', { name: 'Income', exact: true })).toBeVisible();
      await maple.getByRole('textbox', { name: 'Amount' }).fill('75');
      await maple.getByRole('combobox', { name: 'Home' }).selectOption('Unit 1B');
      await check(page);
      await maple.getByRole('button', { name: 'Save income' }).click();
      await expect(page.getByText('Income saved')).toBeVisible();
      await expect(maple.getByText('$3,775 left')).toBeVisible();
      const one = maple.getByRole('button', { name: /^Coin-Op Laundry/ });
      await expect(one).toContainText('Unit 1B');
      expect(await db.otherIncome.findFirstOrThrow({ where: saved })).toMatchObject({
        unitId: vacant,
      });
      await check(page);

      await one.click();
      await maple.getByRole('button', { name: 'Remove' }).click();
      const sure = page.getByRole('dialog', { name: 'Remove this income?' });
      await expect(sure).toContainText('$75.00');
      await sure.getByRole('button', { name: 'Remove' }).click();
      await expect(page.getByText('Income removed')).toBeVisible();
      await expect(maple.getByText('$3,700 left')).toBeVisible();
      expect(await db.otherIncome.count({ where: { organizationId } })).toBe(0);
      await expect(page).toHaveURL(new RegExp(`/money\\?property=${propertyId}$`));
      expect(month).toBe(monthKey(new Date()));
    });

    test('comes back by itself, until it stops', async ({ page }) => {
      const { email, organizationId, propertyId } = await start();
      const month = monthKey(new Date());
      const before = addMonths(month, -1);
      await signInTo(page, `/money?property=${propertyId}`, email, PASSWORD);
      const maple = beside(page, 'Maple Court');
      await maple.getByRole('button', { name: 'Add income' }).click();
      await maple.getByRole('combobox', { name: 'Category' }).selectOption('Parking');
      await maple.getByRole('textbox', { name: 'Amount' }).fill('120');
      await maple.getByLabel('Date').fill(`${before}-01`);
      await maple.getByRole('combobox', { name: 'Repeats' }).selectOption('Every month');
      await maple.getByRole('textbox', { name: /^Paid by/ }).fill('Sunrise Bakery');
      await expect(maple.getByText('Adds 1 more up to today')).toBeVisible();
      await check(page);
      await maple.getByRole('button', { name: 'Save income' }).click();
      await expect(page.getByText('Income added')).toBeVisible();
      // The one of this month is here as well.
      await expect(maple.getByText('$3,820 left')).toBeVisible();
      const days = () =>
        db.otherIncome
          .findMany({ where: { organizationId }, orderBy: { receivedOn: 'asc' } })
          .then((entries) => entries.map((one) => one.receivedOn.toISOString().slice(0, 10)));
      expect(await days()).toEqual([`${before}-01`, `${month}-01`]);
      const repeats = maple.getByRole('button', { name: /\$120 a month/ });
      await expect(repeats).toContainText('Sunrise Bakery · Next');
      await check(page);

      await repeats.click();
      await expect(maple.getByLabel('Next')).toHaveValue(`${addMonths(month, 1)}-01`);
      await maple.getByRole('textbox', { name: 'Amount' }).fill('130');
      await check(page);
      await maple.getByRole('button', { name: 'Save income' }).click();
      await expect(page.getByText('Income saved')).toBeVisible();
      await maple.getByRole('button', { name: /\$130 a month/ }).click();
      await maple.getByRole('button', { name: 'Stop repeating' }).click();
      const sure = page.getByRole('dialog', { name: 'Stop repeating this income?' });
      await expect(sure).toContainText('What was entered so far stays.');
      await sure.getByRole('button', { name: 'Stop repeating' }).click();
      await expect(page.getByText('No longer repeats')).toBeVisible();
      await expect(maple.getByRole('heading', { name: 'Repeating income' })).toHaveCount(0);
      expect(
        await db.repeatingIncome.findFirstOrThrow({ where: { organizationId } }),
      ).toMatchObject({ nextOn: null });
      // What came in so far stays.
      expect(await days()).toHaveLength(2);
      await expect(maple.getByText('$3,820 left')).toBeVisible();
    });

    test('is with the rent in the returns of a home and of its building', async ({ page }) => {
      const { email, organizationId, propertyId, paid } = await start();
      await signInTo(
        page,
        `/properties/${propertyId}/returns?unit=${paid.unitId}`,
        email,
        PASSWORD,
      );
      await expect(page.getByRole('term').filter({ hasText: 'Other income' })).toHaveCount(0);
      await page.getByRole('group', { name: 'Show' }).getByRole('link', { name: 'Other' }).click();
      await expect(page).toHaveURL(/[?&]list=income/);
      await expect(page.getByText('No other income this period.')).toBeVisible();
      await page.getByRole('button', { name: 'Add income' }).click();
      const form = page.getByRole('dialog', { name: 'Add income' });
      await expect(form.getByLabel('Home')).toHaveValue(paid.unitId);
      await form.getByLabel('Category').selectOption('Storage');
      await form.getByLabel('Amount').fill('40');
      await form.getByLabel('Description').fill('Cage 3');
      await check(page);
      await form.getByRole('button', { name: 'Add income' }).click();
      await expect(page.getByText('Income added')).toBeVisible();
      const row = list(page).getByRole('row').filter({ hasText: 'Cage 3' });
      await expect(row).toContainText('$40.00');
      const own = page.getByRole('term').filter({ hasText: /^Other income$/ });
      await expect(own).toBeVisible();
      await expect(page.getByRole('term').filter({ hasText: 'Shared income' })).toHaveCount(0);
      await check(page);

      // It is for all of the building, and each home has its part.
      await row.getByRole('button', { name: /^Edit Storage/ }).click();
      const edit = page.getByRole('dialog', { name: 'Edit income' });
      await edit.getByLabel('Home').selectOption('Whole building');
      await edit.getByRole('button', { name: 'Save' }).click();
      await expect(page.getByText('Income saved')).toBeVisible();
      await expect(page.getByRole('term').filter({ hasText: 'Shared income' })).toBeVisible();
      await expect(own).toHaveCount(0);
      await expect(list(page)).toHaveCount(0);

      // The panel of the building knows it, and leads to it.
      await page.goto(`/properties?home=${propertyId}`);
      const building = beside(page, 'Maple Court · Whole building');
      const section = building.locator('section').filter({ hasText: 'Other income' });
      await expect(section).toHaveText('Other incomeAddThis year$40');
      await check(page);
      await section.getByRole('button', { name: 'Add income' }).click();
      await building.getByRole('combobox', { name: 'Category' }).selectOption('Vending machines');
      await building.getByRole('textbox', { name: 'Amount' }).fill('12.25');
      await building.getByRole('button', { name: 'Save income' }).click();
      await expect(page.getByText('Income added')).toBeVisible();
      await expect(section).toHaveText('Other incomeAddThis year$52.25');
      await section.getByRole('link', { name: 'This year' }).click();
      await expect(page).toHaveURL(
        `/properties/${propertyId}/returns?list=income&period=YTD#income`,
      );
      const totals = page.getByRole('list', { name: 'Other income by category' });
      await expect(totals.getByRole('listitem')).toHaveText([
        /^Storage\$40/,
        /^Vending machines\$12/,
      ]);
      await totals.getByRole('link', { name: 'Vending machines' }).click();
      await expect(list(page).getByRole('row')).toHaveCount(2);
      await check(page);
      expect(await db.otherIncome.count({ where: { organizationId, unitId: null } })).toBe(2);
    });
  });
