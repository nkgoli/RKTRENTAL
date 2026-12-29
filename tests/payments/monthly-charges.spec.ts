import { expect, test, type Page } from '@playwright/test';
import { connect } from '../../src/lib/db/connect';
import { addExtra } from '../../src/lib/leases/extras';
import { newId } from '../../src/lib/new-id';
import { formatDate } from '../../src/lib/properties/format';
import { fits, ready, saved, seen, signInTo, terms, unfold } from '../lease-create/editor';
import { dueOn, PASSWORD, rented } from './landlord';

/** What is charged with the rent of each month, like parking, and money off the rent. */

const client = connect();
test.afterAll(() => client.$disconnect());

/** The rent of a lease that began a while ago is open. */
const running = dueOn(-9, -10, -11, -12);
/** The same day of a later month, as the app writes it. */
const monthOn = (months: number, days = 0) =>
  formatDate(
    new Date(
      Date.UTC(
        running.getUTCFullYear(),
        running.getUTCMonth() + months,
        running.getUTCDate() + days,
      ),
    ),
  );

const card = (page: Page) => page.getByRole('region', { name: 'Monthly charges' });
/** The lines of the card: what for, when, and how much. */
const lines = async (page: Page) => {
  const rows = await card(page).getByRole('listitem').all();
  return Promise.all(rows.map(async (row) => (await row.innerText()).split('\n').join(' ').trim()));
};
/** As a person sees it, and as an accessibility check does. */
async function check(page: Page) {
  await seen(page);
  await fits(page);
}
/** The app says that it is done, and is told that this was read. */
async function told(page: Page, words: string) {
  const toast = page.getByRole('status').filter({ hasText: words });
  await toast.getByRole('button', { name: 'Dismiss' }).click();
  await expect(toast).toHaveCount(0);
}
async function open(page: Page, path: string) {
  await page.goto(path);
  await page.waitForLoadState('networkidle');
}

for (const [width, height] of [
  [1440, 900],
  [390, 844],
])
  test.describe(`monthly charges at ${width}px`, () => {
    test.use({ viewport: { width, height } });
    test.describe.configure({ timeout: 60_000 });

    test('come with the rent of a lease, and its tenant sees them', async ({ page, browser }) => {
      const { leaseId, manager, tenant } = await rented(client, running);
      await signInTo(page, `/leases/${leaseId}?tab=payments`, manager, PASSWORD);
      const balance = page.getByTestId('balance');
      await expect(balance).toHaveText('$1,850.00');
      await expect(card(page)).toHaveCount(0);

      const add = page.getByRole('button', { name: 'Add charge', exact: true });
      await add.click();
      const charge = page.getByRole('dialog', { name: 'Add charge' });
      await charge.getByText('Monthly', { exact: true }).click();
      await charge.getByRole('textbox', { name: 'Name' }).fill('Parking');
      await charge.getByRole('textbox', { name: 'Each month' }).fill('50');
      // From the next rent on, unless somebody says otherwise.
      const next = monthOn(1);
      await expect(charge.getByRole('combobox', { name: 'Starts' })).not.toHaveValue('');
      await check(page);
      await charge.getByRole('button', { name: 'Add charge' }).click();
      await told(page, 'Charge added');
      await expect(card(page)).toBeVisible();
      expect(await lines(page)).toEqual(['Rent $1,850.00', `Parking From ${next} $50.00`]);
      await expect(balance).toHaveText('$1,850.00');

      // Money off the rent that is open changes what is owed: that is asked first.
      await add.click();
      await charge.getByText('Discount', { exact: true }).click();
      const discount = page.getByRole('dialog', { name: 'Add discount' });
      await discount.getByRole('textbox', { name: 'Name' }).fill('Move-in special');
      await discount.getByRole('textbox', { name: 'Off each month' }).fill('100');
      const starts = discount.getByRole('combobox', { name: 'Starts' });
      await expect(starts).not.toHaveValue('');
      await starts.selectOption({ label: 'Lease start' });
      await discount.getByRole('combobox', { name: 'Ends' }).selectOption({ index: 1 });
      await discount.getByRole('button', { name: 'Add discount' }).click();
      await expect(discount).toContainText('Owed today: $1,850 → $1,750');
      await check(page);
      await discount.getByRole('button', { name: 'Confirm' }).click();
      await told(page, 'Discount added');
      await expect(balance).toHaveText('$1,750.00');
      const special = `Move-in special Until ${monthOn(1, -1)} −$100.00`;
      const parking = `Parking From ${next}`;
      expect(await lines(page)).toEqual([
        ...['Rent $1,850.00', special, 'Total $1,750.00', `${parking} $50.00`],
      ]);
      await check(page);

      await card(page).getByRole('button', { name: 'More about Parking' }).click();
      await card(page).getByRole('button', { name: 'Edit' }).click();
      const editing = page.getByRole('dialog', { name: 'Edit charge' });
      await editing.getByRole('textbox', { name: 'Each month' }).fill('60');
      await expect(
        editing.getByRole('combobox', { name: 'Ends' }).locator('option'),
      ).not.toHaveCount(1);
      await check(page);
      await editing.getByRole('button', { name: 'Save' }).click();
      await told(page, 'Charge saved');
      expect((await lines(page)).at(-1)).toBe(`${parking} $60.00`);

      const context = await browser.newContext({ viewport: { width, height } });
      const theirs = await context.newPage();
      await signInTo(theirs, '/home', tenant, PASSWORD);
      const lease = theirs.getByRole('region', { name: 'Lease', exact: true });
      await expect(lease).toContainText('$1,750 a month');
      await expect(lease).toContainText('$1,910 a month');
      await check(theirs);
      await open(theirs, '/pay');
      await expect(theirs.getByText('Rent $1,850 · Move-in special −$100')).toBeVisible();
      await check(theirs);
      await open(theirs, '/lease');
      const term = (name: string) =>
        theirs.getByRole('term').filter({ hasText: name }).locator('xpath=following-sibling::dd');
      await expect(term('Rent').first()).toContainText('$1,850 a month');
      await expect(term('Monthly charges')).toContainText('Move-in special −$100');
      await expect(term('Monthly charges')).toContainText(`Parking $60From ${next}`);
      await check(theirs);
      await context.close();

      await card(page).getByRole('button', { name: 'More about Move-in special' }).click();
      await card(page).getByRole('button', { name: 'Remove' }).click();
      const removing = page.getByRole('dialog', { name: 'Remove this discount?' });
      await removing.getByRole('button', { name: 'Remove' }).click();
      await expect(removing).toContainText('Owed today: $1,750 → $1,850');
      await check(page);
      await removing.getByRole('button', { name: 'Confirm' }).click();
      await told(page, 'Move-in special removed');
      await expect(balance).toHaveText('$1,850.00');
      await open(page, `/leases/${leaseId}?tab=activity`);
      for (const words of [
        `Parking added: $50 a month from ${next}`,
        'Parking $50 → $60',
        'Move-in special removed',
      ])
        await expect(page.getByRole('listitem').filter({ hasText: words }).first()).toContainText(
          'Morgan Manager',
        );
    });

    test('go on with a renewal, and stand in the lease that is written', async ({ page }) => {
      const { organizationId, leaseId, manager } = await rented(client, running);
      const parking = { id: newId(), name: 'Parking', cents: 5_000, from: null, until: null };
      await addExtra(organizationId, leaseId, parking, { client });
      await signInTo(page, `/leases/new?renew=${leaseId}&fresh=1`, manager, PASSWORD);
      await ready(page);
      const phone = width < 900;
      const side = (name: 'Terms' | 'Lease') =>
        phone ? page.getByRole('button', { name, exact: true }).click() : undefined;
      const paper = page.getByRole('article');
      const row = (name: string) => paper.getByRole('row').filter({ hasText: name });
      const fold = terms(page)
        .locator('details')
        .filter({ has: page.locator('summary').filter({ hasText: /^Monthly charges/ }) });
      await expect(fold.locator('summary')).toContainText('Parking');
      await unfold(page, 'Monthly charges');
      await check(page);

      await fold.getByRole('button', { name: 'Add charge' }).click();
      const adding = page.getByRole('dialog');
      await adding.getByText('Discount', { exact: true }).click();
      await adding.getByRole('textbox', { name: 'Name' }).fill('Loyalty');
      await adding.getByRole('textbox', { name: 'Off each month' }).fill('200');
      await check(page);
      await adding.getByRole('button', { name: 'Add discount' }).click();
      await expect(adding).toHaveCount(0);
      await expect(fold.getByRole('button', { name: /^Loyalty/ })).toContainText('−$200');
      await side('Lease');
      await expect(row('Parking').first()).toContainText('$50.00');
      await expect(row('Loyalty').first()).toContainText('-$200.00');
      await check(page);
      await side('Terms');

      await fold.getByRole('button', { name: /^Parking/ }).click();
      await adding.getByRole('button', { name: 'Remove' }).click();
      await expect(adding).toHaveCount(0);
      await expect(fold.getByRole('button', { name: 'Add charge' })).toBeFocused();
      await saved(page);
      // Left here, it opens here again.
      await page.reload();
      await ready(page);
      await expect(fold.locator('summary')).toContainText('Loyalty');
      await expect(fold.locator('summary')).not.toContainText('Parking');
      // The lease that runs keeps its own.
      await open(page, `/leases/${leaseId}?tab=payments`);
      expect(await lines(page)).toEqual(['Rent $1,850.00', 'Parking $50.00', 'Total $1,900.00']);
    });
  });
