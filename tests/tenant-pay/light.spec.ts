import { expect, test } from '@playwright/test';

for (const width of [1280, 390]) {
  test(`payment composition and keyboard review at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/sign-in');
    await page.getByLabel('Email address').fill('alex.rivera@email.com');
    await page
      .getByLabel('Password')
      .fill(process.env.ROCKETRENTAL_DEMO_TENANT_PASSWORD ?? 'AlexDemo#2026');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/home$/);
    await page.goto('/pay');
    const amount = page.getByRole('textbox', { name: 'Amount' });
    await expect(amount).toBeVisible();
    await page.screenshot({ path: `test-results/tenant-pay-${width}.png`, fullPage: true });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    // The button to pay with is on the first screen of a phone, whatever stands above it.
    if (width === 390) await expect(page.locator('#review-payment')).toBeInViewport({ ratio: 1 });
    await amount.fill('500.00');
    await amount.press('Enter');
    const review = page.getByRole('dialog', { name: 'Confirm payment' });
    await expect(review.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await expect(review.getByRole('definition')).toContainText(['Bank transfer', '$500', '$500']);
    await page.keyboard.press('Tab');
    await expect(review.getByRole('button', { name: 'Pay $500' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: 'Pay $500' })).toBeFocused();
    await page.getByRole('radio', { name: /^Credit card/ }).check();
    await page.getByRole('button', { name: /^Pay \$/ }).click();
    await expect(review.getByRole('term')).toHaveText([
      'Pay with',
      'Amount',
      'Card fee (2.9%)',
      'Total charged',
    ]);
    await expect(review.getByRole('definition')).toContainText([
      'Credit card',
      '$500',
      '$14.50',
      '$514.50',
    ]);
    await page.screenshot({ path: `test-results/tenant-pay-review-${width}.png` });
  });
}
