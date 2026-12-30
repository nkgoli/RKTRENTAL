import { expect, test, type Page } from '@playwright/test';
import { connect } from '../../src/lib/db/connect';
import { fullDay } from '../../src/lib/homes/look';
import { addMonths, monthKey, monthStart } from '../../src/lib/ledger/core';
import { office, PASSWORD } from '../homes/office';
import { fits, seen, signInTo } from '../lease-create/editor';

/** What a property is worth: written down, put right and removed, and what the returns make of it. */
const db = connect();
test.afterAll(() => db.$disconnect());

const beside = (page: Page, name: string) => page.getByRole('complementary', { name });
/** As a person sees it, and as an accessibility check does. */
async function check(page: Page) {
  await seen(page);
  await fits(page);
}
/** Maple Court, bought for $400,000 with $300,000 from a bank, and a house nobody said anything of. */
async function start() {
  const landlord = await office(db);
  const { organizationId, propertyId } = landlord;
  await db.property.update({
    where: { id: propertyId },
    data: { purchasePrice: '400000', loanAmount: '300000' },
  });
  const { id: house } = await db.property.create({
    data: {
      ...{ organizationId, name: 'Elm House', type: 'SINGLE_UNIT' },
      ...{ street: '18 Elm St', city: 'Austin', state: 'TX', postalCode: '78701' },
    },
  });
  /** In thousands of dollars, on the first of a month before this one. */
  const worth = (thousands: number, monthsAgo: number, source: string | null = null) =>
    db.propertyValue.create({
      data: {
        ...{ organizationId, propertyId, source, amount: `${thousands}000` },
        valuedOn: monthStart(addMonths(monthKey(new Date()), -monthsAgo)),
      },
    });
  const values = () =>
    db.propertyValue
      .findMany({ where: { organizationId }, orderBy: { valuedOn: 'asc' } })
      .then((all) => all.map(({ amount, source }) => [Number(amount), source]));
  return { ...landlord, house, worth, values };
}
const first = (monthsAgo: number) => fullDay(`${addMonths(monthKey(new Date()), -monthsAgo)}-01`);

for (const [width, height] of [
  [1440, 900],
  [390, 844],
])
  test.describe(`property values at ${width}px`, () => {
    test.use({ viewport: { width, height } });

    test('are written down in Money, put right and removed', async ({ page }) => {
      const { email, propertyId, worth, values } = await start();
      await worth(420, 13);
      await signInTo(page, `/money?property=${propertyId}`, email, PASSWORD);
      const maple = beside(page, 'Maple Court');
      const section = maple.locator('section').filter({
        has: page.getByRole('heading', { name: 'Value', exact: true }),
      });
      await expect(section).toHaveText(
        `ValueAdd${first(13)}$420,000Equity $120,000Loans $300,000` +
          'Purchase price$400,000+$20,000 since',
      );
      await check(page);

      await section.getByRole('button', { name: 'Add value' }).click();
      await expect(maple.getByRole('heading', { name: 'New value' })).toBeVisible();
      await maple.getByRole('button', { name: 'Save value' }).click();
      await expect(maple.getByText('Enter an amount, like 350,000.')).toBeVisible();
      await maple.getByRole('textbox', { name: 'Amount' }).fill('455,000');
      await maple.getByRole('combobox', { name: /^Source/ }).fill('Appraisal');
      await check(page);
      await maple.getByRole('button', { name: 'Save value' }).click();
      await expect(page.getByText('Value added')).toBeVisible();
      await expect(section).toContainText('$455,000AppraisalEquity $155,000Loans $300,000');
      await expect(section).toContainText(
        `${first(13)}$420,000Purchase price$400,000+$55,000 since`,
      );
      await check(page);

      await section.getByRole('button', { name: /\$455,000/ }).click();
      await expect(maple.getByRole('heading', { name: 'Edit value' })).toBeVisible();
      await maple.getByRole('textbox', { name: 'Amount' }).fill('450,000');
      await maple.getByLabel('Date').fill(`${addMonths(monthKey(new Date()), -13)}-01`);
      await maple.getByRole('button', { name: 'Save value' }).click();
      await expect(maple.getByText('This day has a value already.')).toBeVisible();
      await check(page);
      await maple.getByLabel('Date').fill(`${addMonths(monthKey(new Date()), -1)}-01`);
      await maple.getByRole('button', { name: 'Save value' }).click();
      await expect(page.getByText('Value saved')).toBeVisible();
      await expect(section).toContainText(`ValueAdd${first(1)}$450,000Appraisal`);
      expect(await values()).toEqual([
        [420_000, null],
        [450_000, 'Appraisal'],
      ]);

      // Of all homes it is the sum, and says how many are in it.
      if (width >= 900) {
        await maple.getByRole('button', { name: 'Close' }).click();
        await expect(
          beside(page, 'All homes').getByText('1 of 2 properties$450,000'),
        ).toBeVisible();
        await page.goto(`/money?property=${propertyId}`);
      }
      await section.getByRole('button', { name: /\$450,000/ }).click();
      await maple.getByRole('button', { name: 'Remove' }).click();
      const sure = page.getByRole('dialog', { name: 'Remove this value?' });
      await expect(sure).toContainText(`$450,000.00 · ${first(1)}`);
      await sure.getByRole('button', { name: 'Remove' }).click();
      await expect(page.getByText('Value removed')).toBeVisible();
      await expect(section).toContainText(`ValueAdd${first(13)}$420,000Equity $120,000`);
      expect(await values()).toEqual([[420_000, null]]);
    });

    test('are what the returns go by', async ({ page }) => {
      const { email, organizationId, propertyId, house, worth, values } = await start();
      await worth(420, 13);
      await worth(450, 1, 'Appraisal');
      await signInTo(page, '/returns', email, PASSWORD);
      const table = page.getByRole('table', { name: 'Property values' });
      const row = (name: string) => table.getByRole('row').filter({ hasText: name });
      await expect(row('Maple Court')).toHaveText(
        `Maple Court${first(1)} · Appraisal$450,000$300,000$150,000Edit`,
      );
      await expect(row('Elm House')).toHaveText('Elm House———Add');
      await expect(row('Portfolio')).toHaveText(
        'Portfolio1 of 2 properties$450,000$300,000$150,000',
      );
      // A gain of $30,000 in the year between the two, and none is made up.
      await expect(page.getByText(/ROI adds the yearly gain in value, and yield/)).toBeVisible();
      await table.scrollIntoViewIfNeeded();
      await check(page);

      await row('Elm House').getByRole('button', { name: 'Add value of Elm House' }).click();
      const form = page.getByRole('dialog', { name: 'Add value' });
      await form.getByLabel('Amount').fill('250,000');
      await form.getByLabel('Source').fill('Own estimate');
      await check(page);
      await form.getByRole('button', { name: 'Add value' }).click();
      await expect(page.getByText('Value added')).toBeVisible();
      await expect(row('Portfolio')).toHaveText('Portfolio$700,000$300,000$400,000');
      expect(await db.propertyValue.count({ where: { propertyId: house } })).toBe(1);

      // A time that is over has what it was worth and what was owed then.
      const months = [15, 12].map((ago) => addMonths(monthKey(new Date()), -ago));
      await page.goto(`/returns?period=CUSTOM&from=${months[0]}&to=${months[1]}`);
      await expect(row('Maple Court')).toContainText(`Maple Court${first(13)}$420,000`);
      await expect(row('Elm House')).toContainText('$250,000');
      await check(page);

      // On its own page it has every value, and what is missing about its loan.
      await db.mortgage.create({
        data: {
          ...{ organizationId, propertyId, lender: 'Lone Oak Bank', monthlyPayment: '1000' },
          firstPaymentOn: monthStart(addMonths(monthKey(new Date()), -4)),
        },
      });
      await page.goto(`/properties/${propertyId}/returns`);
      const card = page.locator('#values');
      await expect(card.getByRole('listitem')).toHaveText([
        `${first(1)}Appraisal$450,000Edit`,
        `${first(13)}$420,000Edit`,
        'Purchase price+$50,000 since$400,000Edit',
      ]);
      await expect(card.getByRole('definition')).toHaveText(['$450,000', 'Add loan amount', '—']);
      await card.scrollIntoViewIfNeeded();
      await check(page);
      await card.getByRole('button', { name: 'Add loan amount' }).click();
      const loan = page.getByRole('dialog', { name: 'Edit mortgage' });
      await loan.getByLabel(/^Loan amount/).fill('100,000');
      await loan.getByLabel(/^Interest rate/).fill('0');
      await loan.getByRole('button', { name: 'Save' }).click();
      await expect(page.getByText('Mortgage saved')).toBeVisible();
      // Five payments so far, on the first of each month.
      await expect(card.getByRole('definition')).toHaveText(['$450,000', '$95,000', '$355,000']);

      await card.getByRole('button', { name: `Edit value of ${first(13)}` }).click();
      const edit = page.getByRole('dialog', { name: 'Edit value' });
      await expect(edit.getByLabel('Amount')).toHaveValue('420,000.00');
      await edit.getByRole('button', { name: 'Remove' }).click();
      const sure = page.getByRole('dialog', { name: 'Remove this value?' });
      await sure.getByRole('button', { name: 'Remove' }).click();
      await expect(page.getByText('Value removed')).toBeVisible();
      await expect(card.getByRole('listitem')).toHaveCount(2);
      expect(await values()).toEqual([
        [450_000, 'Appraisal'],
        [250_000, 'Own estimate'],
      ]);
      await check(page);

      // Where a value is missing, a link opens the form.
      await page.goto(`/properties/${propertyId}/returns?value=new#values`);
      await expect(page.getByRole('dialog', { name: 'Add value' })).toBeVisible();
      await page.goto('/returns?value=new#values');
      await expect(page.getByRole('dialog', { name: 'Add value' })).toBeVisible();
    });
  });
