import { expect, test, type Page } from '@playwright/test';
import { email, password, tenant, withMaintenanceAccount } from './fixture';

/** A tenant phones about a repair: the manager enters it for them, and they can follow it. */
withMaintenanceAccount();
test.describe.configure({ timeout: 60_000 });

async function signIn(page: Page, address: string, landing: RegExp) {
  await page.goto('/sign-in');
  await page.getByRole('textbox', { name: 'Email address', exact: true }).fill(address);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(landing);
}
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);
const input = (date: Date) => date.toISOString().slice(0, 10);
const written = (date: Date, options: Intl.DateTimeFormatOptions) =>
  date.toLocaleDateString('en-US', { day: 'numeric', timeZone: 'UTC', ...options });
const short = (date: Date) => written(date, { month: 'short', year: 'numeric' });
const reported = (date: Date) => `Reported ${written(date, { month: 'long' })}`;

for (const width of [1440, 390])
  test(`a repair a tenant phones in at ${width}`, async ({ page, browser }) => {
    const viewport = { width, height: width === 390 ? 844 : 1000 };
    const fits = () =>
      page.evaluate(
        () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
      );
    await page.setViewportSize(viewport);
    await signIn(page, email, /\/dashboard$/);

    // From the tenant's page the form knows who called; the day can be put back.
    await page.goto(`/tenants/${tenant.id}`);
    const repairs = page.locator('#tenant-repairs');
    await repairs.getByRole('link', { name: 'New repair' }).click();
    const form = page.getByRole('form', { name: 'New repair', exact: true });
    await expect(form.getByRole('combobox', { name: 'Reported by' })).toHaveValue(tenant.id);
    await expect(form.getByLabel('Date reported')).toHaveValue(/^\d{4}-\d\d-\d\d$/);
    expect(await fits()).toBe(true);
    const title = `Phoned in ${width} ${Date.now()}`;
    await form.getByRole('textbox', { name: 'Title', exact: true }).fill(title);
    await form.getByLabel('Date reported').fill(input(daysAgo(3)));
    await form.getByRole('button', { name: 'Save repair', exact: true }).click();
    await page.getByRole('link', { name: 'Back to tenant', exact: true }).click();
    const row = repairs.locator('[id^="request-"]').filter({ hasText: title });
    await expect(row).toContainText(short(daysAgo(3)));
    await expect(row).toContainText('New');
    expect(await fits()).toBe(true);

    // It is the tenant's own repair: with its day, and open for their comments.
    const portal = await browser.newPage({ viewport });
    await signIn(portal, tenant.email, /\/home$/);
    await portal.goto('/repairs');
    const card = portal.locator('article').filter({ hasText: title });
    await expect(card).toContainText(reported(daysAgo(3)));
    await card.getByLabel(`Add a comment to ${title}`).fill('It drips all night.');
    await card.getByRole('button', { name: 'Send' }).click();
    await expect(portal.getByText('Comment added.')).toBeVisible();

    // The manager reads it, and puts right what was entered.
    await row.getByRole('link', { name: title }).click();
    await expect(page.getByText('It drips all night.')).toBeVisible();
    const record = page.getByRole('region', { name: 'Record' });
    await expect(record.getByRole('link', { name: tenant.name })).toBeVisible();
    await page.getByLabel('Reported by').selectOption('Manager');
    await page.getByLabel('Date reported').fill(input(daysAgo(5)));
    await page.getByRole('button', { name: 'Save changes', exact: true }).click();
    await expect(record).toContainText(short(daysAgo(5)));
    await expect(record.getByRole('link', { name: tenant.name })).toHaveCount(0);
    expect(await fits()).toBe(true);
    await portal.reload();
    await expect(card).toContainText(reported(daysAgo(5)));
    await expect(card.getByRole('button', { name: 'Send' })).toHaveCount(0);
    await portal.close();
  });
