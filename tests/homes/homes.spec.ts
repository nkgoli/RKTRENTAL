import { expect, test, type Page } from '@playwright/test';
import { connect } from '../../src/lib/db/connect';
import { fits, seen, signInTo } from '../lease-create/editor';
import { office, PASSWORD } from './office';

/** The homes, and what is written down beside one of them. */
const db = connect();
test.afterAll(() => db.$disconnect());

const tile = (page: Page, name: RegExp) => page.getByRole('link', { name });
const beside = (page: Page, name: string) => page.getByRole('complementary', { name });
/** As a person sees it, and as an accessibility check does. */
async function check(page: Page) {
  await seen(page);
  await fits(page);
}

for (const [width, height] of [
  [1440, 900],
  [390, 844],
])
  test.describe(`homes at ${width}px`, () => {
    test.use({ viewport: { width, height } });

    test('a reminder goes out, and the rent is written down when it comes', async ({ page }) => {
      const { email, organizationId, late } = await office(db);
      await signInTo(page, '/properties', email, PASSWORD);
      await expect(page.getByRole('heading', { name: 'Homes', level: 1 })).toBeVisible();
      await expect(tile(page, /^Maple Court 2A, Alex Rivera, \w+ paid$/)).toBeVisible();
      await expect(tile(page, /^Maple Court 1B, Vacant$/)).toBeVisible();
      await check(page);

      await tile(page, /^Maple Court 2B, Dana Das, \$[\d,]+(\.\d\d)? late$/).click();
      await expect(page).toHaveURL(new RegExp(`/properties\\?home=${late.unitId}$`));
      const home = beside(page, 'Maple Court 2B');
      await expect(home.getByRole('link', { name: 'Dana Das', exact: true })).toBeVisible();
      await check(page);

      await home.getByRole('button', { name: 'Send reminder' }).click();
      await home.getByRole('textbox', { name: /^To Dana Das/ }).fill('Hi Dana, the rent is open.');
      await check(page);
      await home.getByRole('button', { name: 'Send', exact: true }).click();
      await expect(page.getByText('Reminder recorded, not sent')).toBeVisible();
      await expect(home.getByText('Reminder sent')).toBeVisible();
      const [reminder] = await db.paymentReminderAttempt.findMany({ where: { organizationId } });
      expect(reminder).toMatchObject({
        recipient: 'dana@example.test',
        body: 'Hi Dana, the rent is open.',
        status: 'MOCK_RECORDED',
      });

      await home.getByRole('button', { name: 'Record payment' }).click();
      const amount = home.getByRole('textbox', { name: 'Amount' });
      const owed = await amount.inputValue();
      expect(owed).toMatch(/^3,\d\d\d\.00$/);
      await home.getByRole('button', { name: 'Save payment' }).click();
      await expect(home.getByRole('alert')).toHaveText('Choose how it was paid.');
      await home.getByText('Check', { exact: true }).click();
      await expect(home.getByRole('alert')).toHaveCount(0);
      await home.getByRole('textbox', { name: 'Check number' }).fill('2041');
      await check(page);
      await home.getByRole('button', { name: 'Save payment' }).click();
      await expect(page.getByText('Payment recorded')).toBeVisible();
      await expect(home.getByText(/^\w+ paid$/)).toBeVisible();
      const paid = await db.payment.findFirstOrThrow({
        where: { leaseId: late.id, checkNumber: '2041' },
      });
      expect(paid).toMatchObject({ paidWith: 'CHECK', status: 'SUCCEEDED' });
      expect(Number(paid.amount)).toBe(Number(owed.replace(',', '')));

      // It is still there after reloading, and Back is the way out of it.
      await page.reload();
      await expect(home.getByText(/^\w+ paid$/)).toBeVisible();
      await home.getByRole('button', { name: 'Close' }).click();
      await expect(home).toHaveCount(0);
      await expect(page).toHaveURL(/\/properties$/);
      await expect(tile(page, /^Maple Court 2B, Dana Das, \w+ paid$/)).toBeVisible();
      await tile(page, /^Maple Court 2A/).click();
      await expect(beside(page, 'Maple Court 2A')).toBeVisible();
      await page.goBack();
      await expect(beside(page, 'Maple Court 2A')).toHaveCount(0);
    });

    test('a repair somebody phoned in is added from anywhere, and done', async ({ page }) => {
      const { email, paid } = await office(db);
      await signInTo(page, '/tenants', email, PASSWORD);
      await page.getByRole('button', { name: 'Add', exact: true }).click();
      await check(page);
      await page.getByRole('link', { name: 'Repair', exact: true }).click();
      const picker = beside(page, 'Repair');
      await expect(picker.getByRole('button', { name: /1B/ })).toBeVisible();
      await picker.getByRole('searchbox', { name: 'Home or tenant' }).fill('rivera');
      await check(page);
      await page.keyboard.press('Enter');

      const home = beside(page, 'Maple Court 2A');
      await home.getByRole('textbox', { name: 'What' }).fill('Loose door handle');
      await home.getByRole('combobox', { name: 'Reported by' }).selectOption('Alex Rivera');
      await check(page);
      await home.getByRole('button', { name: 'Save repair' }).click();
      await expect(page.getByText('Repair recorded')).toBeVisible();
      const first = { unitId: paid.unitId, title: 'Loose door handle' };
      expect(await db.maintenanceRequest.findFirstOrThrow({ where: first })).toMatchObject({
        status: 'NEW',
        tenantId: paid.tenantId,
      });

      await home.getByRole('button', { name: 'Close' }).click();
      await page.getByRole('button', { name: 'Repairs', exact: true }).click();
      await expect(page).toHaveURL(/\?look=repairs$/);
      await tile(page, /^Maple Court 2A, Alex Rivera, 1 open$/).click();
      await home.getByRole('button', { name: 'Assign' }).click();
      await home.getByText('Done', { exact: true }).click();
      await home.getByRole('textbox', { name: 'Cost' }).fill('85');
      await home.getByRole('combobox', { name: 'Who' }).fill('Sam the handyman');
      await check(page);
      await home.getByRole('button', { name: 'Save repair' }).click();
      await expect(page.getByText('Repair saved')).toBeVisible();
      await expect(home.getByText('None open')).toBeVisible();
      expect(await db.maintenanceRequest.findFirstOrThrow({ where: first })).toMatchObject({
        status: 'DONE',
        vendorName: 'Sam the handyman',
      });
    });

    test('leases that were signed on paper are uploaded: the next one, and one that is over', async ({
      page,
    }) => {
      const { email, ending } = await office(db);
      const scan = (name: string) => ({
        name,
        mimeType: 'application/pdf',
        buffer: Buffer.from('%PDF-1.4\n%%EOF'),
      });
      await signInTo(page, '/leases', email, PASSWORD);
      await page.getByRole('link', { name: 'Upload lease', exact: true }).first().click();
      const picker = beside(page, 'Upload lease');
      await expect(picker.getByRole('button', { name: /1B/ })).toBeVisible();
      await picker.getByRole('searchbox', { name: 'Home or tenant' }).fill('kim lee');
      await page.keyboard.press('Enter');

      // Kim stays. What the lease of today says is there already.
      const home = beside(page, 'Maple Court 1A');
      const which = home.getByRole('radiogroup', { name: 'Which lease' });
      await which.getByText('Next', { exact: true }).click();
      await expect(home.getByText('Kim Lee', { exact: true }).first()).toBeVisible();
      const { startDate, endDate } = await db.lease.findUniqueOrThrow({ where: { id: ending.id } });
      const next = new Date(endDate.getTime() + 86_400_000).toISOString().slice(0, 10);
      await expect(home.getByLabel('Starts')).toHaveValue(next);
      await home.getByLabel('Upload lease').setInputFiles([scan('Lease.pdf'), scan('Pets.pdf')]);
      await home.getByLabel('Ends').fill(`${Number(next.slice(0, 4)) + 1}-12-31`);
      await home.getByLabel('Each month').fill('1950');
      await check(page);
      await home.getByRole('button', { name: 'Save lease' }).click();
      await expect(page.getByText('Lease saved')).toBeVisible();
      const [renewed] = await db.lease.findMany({
        where: { unitId: ending.unitId, id: { not: ending.id } },
        include: { documents: { orderBy: { name: 'asc' } }, tenants: true, charges: true },
      });
      expect(renewed).toMatchObject({ status: 'ACTIVE', eSignStatus: 'SIGNED_ELSEWHERE' });
      expect(renewed.documents.map(({ name }) => name)).toEqual(['Lease.pdf', 'Pets.pdf']);
      expect(renewed.tenants.map(({ tenantId }) => tenantId)).toEqual([ending.tenantId]);
      expect([Number(renewed.monthlyRent), renewed.charges.length]).toEqual([1950, 0]);

      // Somebody lived there before Kim.
      await home.getByLabel('More about Maple Court 1A').click();
      await home.getByRole('button', { name: 'Upload lease' }).click();
      await which.getByText('Past', { exact: true }).click();
      await home.getByLabel('Upload lease').setInputFiles(scan('Old lease.pdf'));
      await home.getByLabel('Name').fill('Pat Moore');
      const before = startDate.getUTCFullYear() - 2;
      await home.getByLabel('Starts').fill(`${before}-03-01`);
      await home.getByLabel('Ends').fill(`${before + 1}-02-28`);
      await home.getByLabel('Each month').fill('1700');
      await check(page);
      await home.getByRole('button', { name: 'Save lease' }).click();
      const view = page.getByRole('link', { name: 'View', exact: true }).last();
      await expect(view).toHaveAttribute('href', new RegExp(`^/leases/(?!${renewed.id})`));
      await view.click();
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expect(page.getByText('Pat Moore').first()).toBeVisible();
      await check(page);
      const past = await db.lease.findFirstOrThrow({
        where: { unitId: ending.unitId, status: 'ENDED' },
        include: { documents: true, charges: true },
      });
      expect(page.url()).toContain(past.id);
      expect([past.documents[0].name, past.charges.length]).toEqual(['Old lease.pdf', 0]);

      // Its file is what it says. A phone opens it beside the app.
      await page.getByRole('link', { name: 'Agreement', exact: true }).click();
      const lease = page.getByRole('region', { name: 'Lease agreement' });
      await expect(lease.getByRole('link', { name: 'Preview Old lease.pdf' })).toBeVisible();
      await expect(lease.locator('iframe')).toBeVisible({ visible: width > 900 });
      await check(page);
    });

    test('homes are picked out, listed, and found by name', async ({ page }) => {
      const { email, vacant, propertyId } = await office(db);
      // As it was called before.
      await signInTo(page, '/properties?filter=vacancies', email, PASSWORD);
      await expect(page).toHaveURL(/\/properties\?only=vacant$/);
      const filter = page.getByRole('group', { name: 'Filter' });
      await expect(filter.getByRole('button', { name: /^1\s*Vacant/ })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      // A phone shows the buildings; the list is there for whoever is sent to it.
      if (width < 900) await page.goto('/properties?only=vacant&view=list');
      else await page.getByRole('button', { name: 'List', exact: true }).click();
      const rows = page.getByRole('rowheader');
      await expect(rows).toHaveCount(1);
      await check(page);
      await filter.getByRole('button', { name: /^1\s*Vacant/ }).click();
      await expect(rows).toHaveCount(4);
      await check(page);
      await rows.getByRole('link', { name: 'Maple Court 1B' }).click();
      const home = beside(page, 'Maple Court 1B');
      await expect(home.getByText('No applicants')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(home).toHaveCount(0);

      // Leases that are over soon.
      await page.getByRole('button', { name: 'Leases', exact: true }).click();
      await page.getByRole('button', { name: 'Buildings', exact: true }).click();
      await tile(page, /^Maple Court 1A, Kim Lee/).click();
      await expect(
        beside(page, 'Maple Court 1A').getByRole('link', { name: 'Offer renewal' }),
      ).toBeVisible();
      await check(page);
      await page.keyboard.press('Escape');

      // Find opens beside the homes, wherever it was asked.
      await page.getByRole('button', { name: 'Find' }).click();
      const find = page.getByRole('dialog', { name: 'Find' });
      await find.getByRole('searchbox').fill('dana');
      await expect(find.getByRole('region', { name: 'People' })).toContainText('Maple Court 2B');
      await check(page);
      await page.keyboard.press('Enter');
      await expect(find).toHaveCount(0);
      await expect(beside(page, 'Maple Court 2B')).toBeVisible();
      await page.goto('/leases');
      await page.getByRole('button', { name: 'Find' }).click();
      await find.getByRole('searchbox').fill('maple 1b');
      await find.getByRole('region', { name: 'Homes' }).getByRole('link').first().click();
      await expect(page).toHaveURL(new RegExp(`/properties\\?home=${vacant}$`));
      await expect(home).toBeVisible();

      // What stood under a building is on its own page.
      await page.goto('/properties');
      await page.getByRole('link', { name: 'Maple Court', exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`/properties/${propertyId}$`));
      await expect(page.getByRole('heading', { name: 'Maple Court', level: 1 })).toBeVisible();
    });
  });
