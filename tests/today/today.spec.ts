import { expect, test, type Page } from '@playwright/test';
import { connect } from '../../src/lib/db/connect';
import { isPastGrace, monthKey } from '../../src/lib/ledger/core';
import { fits, seen, signInTo } from '../lease-create/editor';
import { office, PASSWORD } from '../homes/office';

/** What waits when somebody comes in, and doing it from there. */
const db = connect();
test.afterAll(() => db.$disconnect());

/** As a person sees it, and as an accessibility check does. */
async function check(page: Page) {
  await seen(page);
  await fits(page);
}

for (const [width, height] of [
  [1440, 900],
  [390, 844],
])
  test(`what waits is seen to from the list at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const { email, organizationId, propertyId, paid, ending, late } = await office(db);
    await db.maintenanceRequest.create({
      data: {
        organizationId,
        propertyId,
        unitId: paid.unitId,
        title: 'No heat',
        priority: 'URGENT',
      },
    });
    await signInTo(page, '/dashboard', email, PASSWORD);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }),
    );
    const today = page.getByRole('navigation').getByRole('link', { name: /^Today/ });
    await expect(today).toHaveAccessibleName(/^Today\s*2 waiting$/);
    const rows = (group: string) => page.getByRole('region', { name: group }).getByRole('listitem');
    await expect(rows('Now')).toHaveCount(2);
    await expect(rows('Now').nth(0)).toContainText('No heat');
    // Two months of rent. This month's is late once its days of grace are over.
    const { graceDays } = await db.lease.findUniqueOrThrow({ where: { id: late.id } });
    const now = new Date();
    const dueDate = new Date(`${monthKey(now)}-01`);
    const both = isPastGrace({ dueDate }, graceDays, now);
    await expect(rows('Now').nth(1)).toContainText(both ? '$3,700 late' : '$1,850 late');
    const month = page.getByRole('complementary', { name: / rent$/ });
    await expect(month).toContainText('of $5,550');
    await check(page);

    await page.getByRole('button', { name: 'Assign: Maple Court 2A' }).click();
    const home = (name: string) => page.getByRole('complementary', { name });
    const soon = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
    await home('Maple Court 2A').getByLabel('Booked for').fill(soon);
    await home('Maple Court 2A').getByRole('combobox', { name: 'Who' }).fill('Ann the plumber');
    await check(page);
    await home('Maple Court 2A').getByRole('button', { name: 'Save repair' }).click();
    await expect(page.getByText('Repair saved')).toBeVisible();
    await home('Maple Court 2A').getByRole('button', { name: 'Close' }).click();
    await expect(page).toHaveURL(/\/dashboard$/);
    // It stays where it was, and is expected on its day.
    await expect(rows('Now').nth(0)).toContainText(/No heat.*Assigned/);
    await expect(rows('Coming up').filter({ hasText: 'Ann the plumber' })).toHaveCount(1);
    // The menu says so on every page.
    await expect(today).toHaveAccessibleName(/^Today\s*1 waiting$/);
    await page.goto('/tenants');
    await expect(today).toHaveAccessibleName(/^Today\s*1 waiting$/);
    await page.goBack();

    await page.getByRole('button', { name: 'Remind: Maple Court 2B' }).click();
    await home('Maple Court 2B').getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByText('Reminder recorded, not sent')).toBeVisible();
    await home('Maple Court 2B').getByRole('button', { name: 'Close' }).click();
    await expect(rows('Now')).toContainText([/late.*Sent/]);
    await expect(today).toHaveAccessibleName('Today');
    await check(page);
    expect(await db.paymentReminderAttempt.count({ where: { organizationId } })).toBe(1);

    // A row opens its home, looked at for what the row is about.
    await rows('Coming up').filter({ hasText: 'Lease ends' }).getByRole('link').first().click();
    await expect(page).toHaveURL(new RegExp(`/dashboard\\?home=${ending.unitId}&look=leases$`));
    await expect(
      home('Maple Court 1A').getByRole('link', { name: 'Offer renewal' }),
    ).toHaveAttribute('href', `/leasing?home=${ending.unitId}`);
    await page.goBack();
    await expect(home('Maple Court 1A')).toHaveCount(0);
  });

test.describe('where the day is another one than for the server', () => {
  // In the first of the two it is tomorrow from ten in the morning on, in the second it is yesterday
  // until eleven.
  const timezoneId = new Date().getUTCHours() >= 10 ? 'Pacific/Kiritimati' : 'Pacific/Pago_Pago';
  test.use({ timezoneId });

  test('Today is the day of whoever reads', async ({ page }) => {
    const wrong: string[] = [];
    page.on('console', (line) => line.type() === 'error' && wrong.push(line.text()));
    page.on('pageerror', ({ message }) => wrong.push(message));
    const here = (away: number) =>
      new Intl.DateTimeFormat('en-CA', { timeZone: timezoneId }).format(
        new Date(Date.now() + away * 86_400_000),
      );
    expect(here(0)).not.toBe(new Date().toISOString().slice(0, 10));
    const { email, organizationId, propertyId, paid } = await office(db);
    for (const [title, away] of [
      ['Boiler', 0],
      ['Gutter', 1],
    ] as const)
      await db.maintenanceRequest.create({
        data: {
          ...{ organizationId, propertyId, unitId: paid.unitId, title, status: 'ASSIGNED' },
          ...{ vendorName: 'Ann', bookedFor: new Date(here(away)) },
        },
      });
    // Known from the page where they sign in on.
    await signInTo(page, '/dashboard', email, PASSWORD);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      new Date().toLocaleDateString('en-US', {
        ...{ weekday: 'long', month: 'long', day: 'numeric', timeZone: timezoneId },
      }),
    );
    expect(await page.context().cookies()).toContainEqual(
      expect.objectContaining({ name: 'rr_zone', value: timezoneId }),
    );
    const row = (title: string) => page.getByRole('listitem').filter({ hasText: title });
    await expect(row('Boiler')).toContainText('Today');
    await expect(row('Gutter')).toContainText('Tomorrow');
    await page.reload({ waitUntil: 'networkidle' });
    await expect(row('Boiler')).toContainText('Today');
    await expect(row('Gutter')).toContainText('Tomorrow');
    await check(page);
    expect(wrong).toEqual([]);
  });
});

test('nobody else sees it, and a new landlord starts with a home', async ({ page }) => {
  await page.goto('/dashboard');
  await expect(page).toHaveURL(/\/sign-in/);
  const { email, organizationId } = await office(db);
  await db.property.updateMany({ where: { organizationId }, data: { archivedAt: new Date() } });
  await signInTo(page, '/dashboard', email, PASSWORD);
  await expect(page.getByRole('heading', { name: 'No homes yet', level: 1 })).toBeVisible();
  await check(page);
  await page.getByRole('link', { name: 'Add a home' }).click();
  await expect(page).toHaveURL(/\/properties\/new$/);
});
