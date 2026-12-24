import { expect, test } from '@playwright/test';

test('Back to applicants leads to the list every time it is used', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/sign-in');
  await page.getByLabel('Email address').fill('jordan.mills@rocketrental.example');
  await page
    .getByLabel('Password', { exact: true })
    .fill(process.env.ROCKETRENTAL_DEMO_MANAGER_PASSWORD ?? 'JordanDemo#2026');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await page.goto('/applications?applicant=seed-application-rohan');
  const list = page.locator('#applicants');
  const heading = page.getByRole('heading', { name: 'Applicants' });
  const back = page.getByRole('link', { name: /Back to applicants/ });
  await expect(list).not.toBeFocused();
  // The second time the address stays the same, so the browser alone would not move.
  for (let activation = 0; activation < 2; activation++) {
    await back.focus();
    await back.evaluate((link) => link.scrollIntoView());
    await expect(heading).not.toBeInViewport();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/#applicants$/);
    await expect(list).toBeFocused();
    await expect(heading).toBeInViewport();
    await expect(list.getByRole('link').first()).toBeVisible();
  }
  await page.screenshot({
    path: 'tests/screening/evidence/applicant-list-repeat-390.png',
    fullPage: true,
  });
  await back.click();
  await expect(list).toBeFocused();
  await expect(heading).toBeInViewport();
  // Side by side on a desktop there is nothing to go back to.
  await page.setViewportSize({ width: 1440, height: 1000 });
  await expect(back).toBeHidden();
  await expect(heading).toBeInViewport();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(back).toBeVisible();
});
