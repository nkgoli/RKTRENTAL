import { expect, test } from '@playwright/test';
import { fits, seen } from '../lease-create/editor';

test.beforeEach(async ({ page }) => {
  await page.goto('/sign-in');
  await page.getByLabel('Email address').fill('jordan.mills@rocketrental.example');
  await page
    .getByLabel('Password')
    .fill(process.env.ROCKETRENTAL_DEMO_MANAGER_PASSWORD ?? 'JordanDemo#2026');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
});

// The menu is at the top, or at the bottom of a phone and of a small tablet.
for (const width of [1280, 768, 390]) {
  test(`the four places, Find and Add at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    const places = page.getByRole('navigation', { name: width > 900 ? 'Main' : 'Tabs' });
    await expect(page.getByRole('navigation')).toHaveCount(1);
    for (const name of ['Homes', 'Money', 'Leasing', 'Today']) {
      const place = places.getByRole('link', { name: new RegExp(`^${name}`) });
      await place.click();
      await expect(place).toHaveAttribute('aria-current', /page|true/);
      await expect(places.locator('[aria-current]')).toHaveCount(1);
      await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
      await seen(page);
      await fits(page);
    }

    const finder = page.getByRole('button', { name: 'Find', exact: true });
    await finder.click();
    const dialog = page.getByRole('dialog', { name: 'Find' });
    const field = dialog.getByRole('searchbox', { name: 'Find a person, home or file' });
    await expect(field).toBeFocused();
    // A modal dialog: nothing behind it can be reached, and Tab goes round inside it.
    expect(await dialog.evaluate((node) => node.matches(':modal'))).toBe(true);
    await page.keyboard.press('Shift+Tab');
    // Out to the browser's own bar, never to the page behind it.
    expect(
      await page.evaluate(() => Boolean(document.activeElement?.closest('main, nav, header'))),
    ).toBe(false);
    await field.fill('templates');
    const pages = dialog.getByRole('region', { name: 'Go to' }).getByRole('link');
    await expect(pages).toHaveText(['Templates']);
    await seen(page);
    await fits(page);
    await page.keyboard.press('ArrowDown');
    await expect(pages).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(finder).toBeFocused();
    await page.keyboard.press('/');
    await field.fill('templates');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/leases\/templates$/);
    await expect(places.getByRole('link', { name: 'Leasing' })).toHaveAttribute(
      'aria-current',
      'true',
    );

    const add = page.getByRole('button', { name: 'Add', exact: true });
    await add.click();
    const added = page.getByRole('list').filter({ has: page.getByRole('link', { name: 'Cost' }) });
    await expect(added.getByRole('link')).toHaveText([
      'Payment',
      'Repair',
      'Cost',
      'Other income',
      'Tenant',
      'Lease',
      'Upload lease',
      'Home',
    ]);
    await seen(page);
    await page.keyboard.press('Escape');
    await expect(added).toHaveCount(0);
    await expect(add).toBeFocused();

    // What belongs to the account, and every page there is.
    await page.getByRole('button', { name: /^Account menu/ }).click();
    await expect(page.getByRole('link', { name: 'Owners', exact: true })).toBeVisible();
    await seen(page);
    await page.goto('/more');
    await expect(page.getByRole('heading', { name: 'All sections', level: 1 })).toBeVisible();
    await seen(page);
    await fits(page);
    await page.getByRole('main').getByRole('link', { name: 'Leases', exact: true }).click();
    await expect(page).toHaveURL(/\/leases$/);
  });
}

test('shared UI switches and route recovery examples work', async ({ page }) => {
  await page.goto('/ui');
  const receipts = page.getByRole('switch', { name: 'Email receipts' });
  await expect(receipts).toHaveAttribute('aria-checked', 'true');
  await receipts.click();
  await expect(receipts).toHaveAttribute('aria-checked', 'false');
  await expect(page.getByRole('status', { name: 'Loading page' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'No results yet' })).toBeVisible();
});
