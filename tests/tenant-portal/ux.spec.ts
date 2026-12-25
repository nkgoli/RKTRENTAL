import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

async function signIn(page: Page) {
  await page.goto('/sign-in');
  await page.getByLabel('Email address').fill('alex.rivera@email.com');
  await page
    .getByLabel('Password', { exact: true })
    .fill(process.env.ROCKETRENTAL_DEMO_TENANT_PASSWORD ?? 'AlexDemo#2026');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(/\/home$/);
}

/** What has the focus but can't be seen, as it stands behind the bar or the button of the page. */
async function hiddenWhileTabbing(page: Page) {
  const hidden: string[] = [];
  let steps = 0;
  for (; steps < 60; steps++) {
    await page.keyboard.press('Tab');
    const found = await page.evaluate(() => {
      const on = document.activeElement!;
      if (on === document.body || on.closest('nextjs-portal')) return null;
      const box = on.getBoundingClientRect();
      const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      const seen =
        top && (on.contains(top) || top.contains(on) || top.closest('label')?.contains(on));
      return { name: on.getAttribute('aria-label') ?? on.textContent, seen: Boolean(seen) };
    });
    // Once around.
    if (!found) break;
    if (!found.seen) hidden.push(found.name ?? '');
  }
  expect(steps).toBeGreaterThan(3);
  return hidden;
}

for (const width of [390, 1280]) {
  test(`every page works with a keyboard, says where it is and fits at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await signIn(page);
    for (const [path, title] of [
      ['home', 'Maple Court 4B'],
      ['pay', 'Payments'],
      ['lease', 'Lease'],
      ['repairs', 'Repairs'],
      ['repairs/new', 'Report a repair'],
    ] as const) {
      await page.goto(`/${path}`);
      await page.waitForLoadState('networkidle');
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(
        false,
      );
      // What is pressed with a thumb is tall enough for one.
      const low = await page.evaluate(() =>
        [...document.querySelectorAll('header a, header button, main .btn')]
          .filter((node) => node.checkVisibility() && node.getBoundingClientRect().height < 44)
          .map((node) => node.getAttribute('aria-label') ?? node.textContent),
      );
      if (width < 640) expect(low, path).toEqual([]);
      expect(await hiddenWhileTabbing(page), path).toEqual([]);
    }
  });
}

test('Lease photo failure keeps its accessible fallback and document actions', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await page.route('**/lease/photos/**', (route) => route.fulfill({ status: 404, body: '' }));
  await page.goto('/lease');
  await page.getByRole('heading', { name: 'Photos', exact: true }).scrollIntoViewIfNeeded();
  await expect(page.getByRole('img', { name: /Living room — photo unavailable/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /Download Signed lease/ })).toBeAttached();
});

for (const width of [390, 1280]) {
  test(`files, a payment that is not sent and signing out at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await signIn(page);
    const files = page.getByRole('link', { name: 'All files', exact: true });
    await files.focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/#documents$/);
    await expect(page.getByRole('heading', { name: 'Files', exact: true })).toBeInViewport();
    const preview = page.getByRole('link', { name: /Preview Signed lease/ });
    await expect(preview).toHaveAttribute('target', '_blank');
    const own = await page.request.get((await preview.getAttribute('href'))!);
    expect(own.status()).toBe(200);
    expect(own.headers()['content-type']).toContain('application/pdf');

    await page.goto('/pay');
    const amount = page.getByRole('textbox', { name: 'Amount', exact: true });
    await amount.fill('0');
    await expect(amount).toHaveAttribute('aria-invalid', 'true');
    await expect(page.getByRole('main').getByRole('alert')).toHaveText(
      'Enter an amount from $0.01 to $1,850.',
    );
    await expect(page.locator('#review-payment')).toBeDisabled();
    await amount.fill('1850.00');
    await amount.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Confirm payment' });
    await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
    await dialog.evaluate((el) =>
      Promise.all(el.getAnimations().map((animation) => animation.finished)),
    );
    const reviewBounds = await dialog.boundingBox();
    expect(reviewBounds!.y + reviewBounds!.height).toBeLessThanOrEqual(844);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: 'Pay $1,850', exact: true })).toBeFocused();

    await page.goto('/sign-out');
    await page.getByRole('link', { name: 'Stay signed in' }).click();
    await expect(page).toHaveURL(/\/home$/);
    await page.goto('/');
    await expect(page).toHaveURL(/\/home$/);
    await page.getByRole('button', { name: 'Account menu' }).click();
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect(page).toHaveURL(/\/sign-in\?loggedOut=1$/);
    await expect(page.getByRole('status')).toContainText('You have been signed out.');
  });
}

test('account recovery is readable and keyboard accessible at phone width', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/sign-in?error=invalid&next=%2Flease');
  await expect(page.getByRole('main').getByRole('alert')).toContainText('Check your details');
  // The title arrives after the page itself.
  await expect(page).toHaveTitle(/\S/);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.getByRole('button', { name: 'Show characters' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('Password', { exact: true })).toHaveAttribute('type', 'text');
  await page.getByRole('button', { name: 'Hide characters' }).click();
  await page.getByRole('link', { name: 'Forgot password?' }).click();
  await expect(page).toHaveURL(/\/recover$/);
  await expect(page.getByRole('heading', { name: 'Reset your password' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Send reset link' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
  await expect(page).toHaveTitle(/\S/);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.getByRole('link', { name: 'Back to sign in' }).click();
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('main').getByRole('alert')).toContainText(
    'Check your sign-in details.',
  );
  await expect(page.getByLabel('Email address')).toBeFocused();
  await page.goto('/a-page-that-does-not-exist');
  await expect(page.getByRole('heading', { name: 'Page not found', exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(/\/sign-in$/);
});
