import { expect, test } from '@playwright/test';

test('production phone keyboard, eligibility, scope settings and recovery remain usable', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/sign-in');
  await page.getByLabel('Email address').fill('jordan.mills@rocketrental.example');
  await page
    .getByLabel('Password', { exact: true })
    .fill(process.env.ROCKETRENTAL_DEMO_MANAGER_PASSWORD ?? 'JordanDemo#2026');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await page.goto('/applications?applicant=seed-application-rohan');
  await expect(page.getByRole('button', { name: 'Run screening', exact: true })).toBeDisabled();
  const finder = page.getByRole('button', { name: 'Find a page', exact: true });
  await finder.click();
  await expect(page.getByRole('dialog', { name: 'Find a page' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(finder).toBeFocused();
  // The chips narrow the list from the keyboard and keep the applicant that is open.
  const list = page.locator('#applicants');
  await list.getByRole('link', { name: 'Consent 1' }).focus();
  await page.keyboard.press('Enter');
  await expect(list.getByRole('listitem')).toHaveCount(1);
  await expect(page.getByRole('heading', { name: 'Rohan Das' })).toBeVisible();
  await page.screenshot({
    path: 'tests/screening/evidence/production-consent-keyboard-390.png',
    fullPage: true,
  });
  await page.goto('/applications?applicant=seed-application-marcus');
  await expect(page.getByRole('button', { name: 'Approve', exact: true })).toBeDisabled();
  await page.screenshot({
    path: 'tests/screening/evidence/production-pending-390.png',
    fullPage: true,
  });
  await page.goto('/properties/seed-property-maple/applications?unit=seed-unit-maple-7');
  await expect(page.locator('[data-application-group]')).toHaveCount(2);
  await page.getByRole('link', { name: 'Application settings' }).click();
  await expect(page).toHaveURL(/\/integrations#screening-providers$/);
  await expect(page.getByRole('heading', { name: 'Tenant screening providers' })).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
  await page.screenshot({
    path: 'tests/screening/evidence/production-settings-390.png',
    fullPage: true,
  });
  await page.goto('/applications?q=no-such-applicant&applicant=missing');
  await expect(
    page.getByRole('heading', { name: 'Applicant unavailable in this view' }),
  ).toBeVisible();
  await expect(page.getByRole('link', { name: 'Reset review' })).toHaveAttribute(
    'href',
    '/applications',
  );
  await page.screenshot({
    path: 'tests/screening/evidence/production-recovery-390.png',
    fullPage: true,
  });
});
