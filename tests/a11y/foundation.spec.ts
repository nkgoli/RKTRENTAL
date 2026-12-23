import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('/sign-in');
  await page.getByLabel('Email address').fill('jordan.mills@rocketrental.example');
  await page
    .getByLabel('Password')
    .fill(process.env.ROCKETRENTAL_DEMO_MANAGER_PASSWORD ?? 'JordanDemo#2026');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
});

for (const width of [390, 768]) {
  test(`foundation navigation and chart at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await expect(page.getByRole('heading', { name: /^Good \w+, Jordan$/, level: 1 })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    const finder = page.getByRole('button', { name: 'Find a page', exact: true });
    await finder.click();
    const dialog = page.getByRole('dialog', { name: 'Find a page' });
    const filter = dialog.getByRole('searchbox', { name: 'Filter pages' });
    // A modal dialog: nothing behind it can be reached, and Tab goes round inside it.
    expect(await dialog.evaluate((node) => node.matches(':modal'))).toBe(true);
    const close = dialog.getByRole('button', { name: 'Close' });
    await close.focus();
    await page.keyboard.press('Shift+Tab');
    await expect(dialog.getByRole('link').last()).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(close).toBeFocused();
    await filter.fill('templates');
    await expect(dialog.getByRole('link')).toHaveText(['Lease templates']);
    await page.keyboard.press('ArrowDown');
    await expect(dialog.getByRole('link', { name: 'Lease templates' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(finder).toBeFocused();
    expect(await page.evaluate(() => document.body.style.overflow)).not.toBe('hidden');

    await page.getByRole('link', { name: '2Y', exact: true }).click();
    await expect(page).toHaveURL(/\/dashboard\?range=2Y$/);
    await expect(page.getByRole('link', { name: '2Y', exact: true })).toHaveAttribute(
      'aria-current',
      'true',
    );
    await page.getByText('View monthly amounts', { exact: true }).click();
    await expect(
      page.getByRole('region', { name: 'Monthly rent collection amounts' }).locator('tbody tr'),
    ).toHaveCount(24);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    // The title arrives after the page itself.
    await expect(page).toHaveTitle(/\S/);
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);

    await finder.click();
    await dialog.getByRole('link', { name: 'Properties', exact: true }).click();
    await expect(page).toHaveURL(/\/properties$/);
    await expect(page.getByRole('heading', { name: 'Properties', level: 1 })).toBeVisible();
    await expect(dialog).toHaveCount(0);

    // The bar at the bottom leads to the main sections, and to the list of all of them.
    const bar = page.getByRole('navigation', { name: 'Sections' });
    await expect(bar.getByRole('link', { name: 'Properties' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await bar.getByRole('link', { name: 'Sections' }).click();
    await expect(page.getByRole('heading', { name: 'All sections', level: 1 })).toBeVisible();
    await page.getByRole('main').getByRole('link', { name: 'Leases' }).click();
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
