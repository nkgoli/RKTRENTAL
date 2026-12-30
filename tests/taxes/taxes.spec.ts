import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { connect } from '../../src/lib/db/connect';
import { usd } from '../../src/lib/homes/look';
import { office, PASSWORD } from '../homes/office';
import { fits, seen, signInTo } from '../lease-create/editor';

/** What a landlord does with a year for the tax return: look, enter what is missing, take it along. */
const db = connect();
test.afterAll(() => db.$disconnect());

const beside = (page: Page, name: string) => page.getByRole('complementary', { name });
const now = new Date();
const year = now.getUTCFullYear();
const dollars = (amount: number) => usd(amount * 100);

/** Maple Court with a loan nobody knows much about, and what one of its homes cost last year. */
async function start() {
  const landlord = await office(db);
  const { organizationId, propertyId, paid } = landlord;
  await db.mortgage.create({
    data: {
      ...{ organizationId, propertyId, lender: 'Lone Oak Bank', monthlyPayment: '1199.10' },
      firstPaymentOn: new Date(`${year - 1}-01-01`),
    },
  });
  await db.expense.create({
    data: {
      ...{ organizationId, propertyId, category: 'REPAIRS', amount: '320.40' },
      ...{ occurredOn: new Date(`${year - 1}-06-30`), vendor: 'Keyline Services' },
      unitId: paid.unitId,
    },
  });
  const rents = await db.payment.aggregate({
    where: { organizationId, status: 'SUCCEEDED', paidAt: { gte: new Date(`${year}-01-01`) } },
    _sum: { amount: true },
  });
  return { ...landlord, rent: Number(rents._sum.amount) };
}

for (const [width, height] of [
  [1440, 900],
  [390, 844],
])
  test.describe(`taxes at ${width}px`, () => {
    test.use({ viewport: { width, height } });
    const check = async (page: Page) => {
      await seen(page);
      await fits(page);
    };

    test('a year is completed and taken along', async ({ page }) => {
      const { email, propertyId, rent } = await start();
      await signInTo(page, `/taxes?year=${year}`, email, PASSWORD);
      const heading = page.getByRole('heading', { level: 1 });
      await expect(heading).toHaveText(`Taxes ${year} so far`);
      await check(page);

      // On a phone the lines are where the missing amounts are asked for.
      const maple = beside(page, 'Maple Court');
      if (width > 900)
        await page.getByRole('button', { name: 'Add interest, Maple Court' }).click();
      else {
        await page.getByRole('link', { name: 'Maple Court' }).click();
        await maple.getByRole('button', { name: 'Mortgage interest, Add' }).click();
      }
      await expect(page).toHaveURL(new RegExp(`property=${propertyId}`));
      await maple.getByLabel('Lone Oak Bank').fill('a lot');
      await maple.getByRole('button', { name: 'Save interest' }).click();
      await expect(maple.getByText('Enter an amount, like 9,480.00.')).toBeVisible();
      await check(page);
      await maple.getByLabel('Lone Oak Bank').fill('9,480.40');
      await maple.getByRole('button', { name: 'Save interest' }).click();
      await expect(page.getByText('Interest saved')).toBeVisible();
      await expect(maple.getByRole('button', { name: 'Mortgage interest, $9,480' })).toBeVisible();

      await maple.getByRole('button', { name: 'Depreciation, Add' }).click();
      await maple.getByLabel('Building value').fill('330,000');
      await maple.getByRole('button', { name: 'Save depreciation' }).click();
      await expect(maple.getByText('Enter a date.')).toBeVisible();
      await maple.getByLabel('Up for rent since').fill(`${year - 1}-01-10`);
      await check(page);
      await maple.getByRole('button', { name: 'Save depreciation' }).click();
      await expect(page.getByText('Depreciation saved')).toBeVisible();
      const writtenOff = (now.getUTCMonth() + 1) * 1000;
      await expect(
        maple.getByRole('button', { name: `Depreciation, ${dollars(writtenOff)}` }),
      ).toBeVisible();
      const left = Math.round(rent) - 9_480 - writtenOff;
      const result = `${dollars(Math.abs(left))} ${left < 0 ? 'loss' : 'income'}`;
      await expect(maple.getByText(result)).toBeVisible();
      await check(page);

      await maple.getByRole('button', { name: 'Close' }).click();
      await page.getByRole('button', { name: 'Earlier year' }).click();
      await expect(heading).toHaveText(`Taxes ${year - 1}`);
      await expect(page.getByRole('button', { name: 'Earlier year' })).toBeDisabled();
      await check(page);
      const [file] = await Promise.all([
        page.waitForEvent('download'),
        page.getByRole('link', { name: 'Download' }).click(),
      ]);
      expect(file.suggestedFilename()).toBe(`Taxes ${year - 1}.zip`);
      const text = await readFile(await file.path(), 'utf8');
      expect(text).toContain('Summary.csv');
      expect(text).toContain(`${year - 1}-06-30,Maple Court,2A,Repairs,14,320.40,Keyline Services`);
      expect(text).toContain('14,Repairs,320,320,');
    });

    test('Money leads there, and it leads back to the costs', async ({ page }) => {
      const { email } = await start();
      await signInTo(page, `/money?when=${year - 1}`, email, PASSWORD);
      await page.getByLabel('More').click();
      await page.getByRole('link', { name: 'Taxes' }).click();
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(`Taxes ${year - 1}`);
      if (width < 900) await page.getByRole('link', { name: 'Maple Court' }).click();
      const maple = beside(page, 'Maple Court');
      await maple.getByRole('link', { name: 'See costs' }).click();
      await expect(page).toHaveURL(new RegExp(`/money\\?when=${year - 1}&property=`));
      await expect(maple.getByRole('button', { name: /^Repairs/ })).toBeVisible();
    });
  });
