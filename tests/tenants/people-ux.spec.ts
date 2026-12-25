import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test.beforeEach(async ({ page }) => {
  await page.goto('/sign-in');
  await page.getByLabel('Email address').fill('jordan.mills@rocketrental.example');
  await page
    .getByLabel('Password', { exact: true })
    .fill(process.env.ROCKETRENTAL_DEMO_MANAGER_PASSWORD ?? 'JordanDemo#2026');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
});

for (const width of [1280, 390]) {
  test(`tenant directory, profile and validation at ${width}px`, async ({ page }) => {
    const serializationErrors: string[] = [];
    page.on('console', (message) => {
      if (/Only plain objects|Decimal objects/.test(message.text())) {
        serializationErrors.push(message.text());
      }
    });
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/tenants?view=directory&property=seed-property-maple');
    await page.waitForLoadState('networkidle');
    const tenantSearch = page.getByRole('searchbox', { name: 'Name, email, phone or unit' });
    await tenantSearch.pressSequentially('alex.rivera', { delay: 30 });
    await tenantSearch.press('Enter');
    await expect(page).toHaveURL(/view=directory/);
    await expect(page).toHaveURL(/property=seed-property-maple/);
    await expect(page).toHaveURL(/q=alex.rivera/);
    await page
      .getByRole('link', { name: /Alex Rivera/ })
      .first()
      .click();
    await expect(page.getByRole('heading', { name: 'Alex Rivera', exact: true })).toBeVisible();
    await expect(page.locator('#contact a').first()).toHaveAttribute(
      'href',
      'mailto:alex.rivera@email.com',
    );
    await expect(
      page.locator('#lease-summary').getByRole('link', { name: 'Unit 4B', exact: true }),
    ).toHaveAttribute('href', '/properties/seed-property-maple?unit=seed-unit-maple-11');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.getByRole('link', { name: 'Edit profile', exact: true }).click();
    const editForm = page.locator('#edit-profile');
    await expect(editForm.getByLabel('Full name', { exact: true })).toHaveValue('Alex Rivera');
    expect(serializationErrors).toEqual([]);
    expect((await new AxeBuilder({ page }).include('main').analyze()).violations).toEqual([]);
    await editForm.getByLabel('Full name', { exact: true }).fill('');
    await editForm.getByRole('button', { name: 'Save changes', exact: true }).click();
    await expect(editForm.locator('[name=name]')).toBeFocused();
    await expect(editForm.locator('[name=name]')).toHaveAttribute('aria-invalid', 'true');
    await editForm.getByRole('link', { name: 'Cancel', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Alex Rivera', exact: true })).toBeVisible();
    await page.getByRole('link', { name: 'Tenants', exact: true }).click();
    await expect(page).toHaveURL(/q=alex.rivera/);
    await page.getByRole('link', { name: 'Status', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Payment setup' })).toBeVisible();
    const checklist = page.getByRole('region', { name: 'Tenant payment setup' });
    if (width === 390)
      expect(await checklist.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    expect((await new AxeBuilder({ page }).include('main').analyze()).violations).toEqual([]);
    // Tenants come with a home, or from their application, which keeps the property.
    await expect(page.getByRole('link', { name: 'Add tenant', exact: true })).toHaveAttribute(
      'href',
      '/properties?add=tenants',
    );
    const review = page.getByRole('link', { name: 'Review applications', exact: true });
    await expect(review).toHaveAttribute('href', '/applications?propertyId=seed-property-maple');
    await review.focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/applications\?propertyId=seed-property-maple$/);
    await page.goto('/tenants?view=directory&property=seed-property-maple&add=1');
    await expect(page).toHaveURL(/\/applications\?propertyId=seed-property-maple$/);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.goto('/tenants?add=1');
    await expect(page).toHaveURL(/\/applications$/);
    await page.goto('/tenants?q=zz-no-match-ux');
    await expect(page.getByRole('heading', { name: 'No tenants match this view' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  });

  test(`applicant review retains scope and consent at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/properties/seed-property-maple/applications?unit=seed-unit-maple-7');
    const settings = page.getByRole('link', { name: /^Application settings/ });
    await expect(settings).toHaveAttribute('href', '/integrations#screening-providers');
    await settings.click();
    await expect(page).toHaveURL(/\/integrations#screening-providers$/);
    await expect(page.getByRole('combobox', { name: 'Default screening package' })).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(
      /\/properties\/seed-property-maple\/applications\?unit=seed-unit-maple-7$/,
    );
    await page.getByRole('link', { name: /Rohan Das rohan\.das@example\.com/ }).click();
    await expect(page).toHaveURL(/propertyId=seed-property-maple/);
    await expect(page).toHaveURL(/unitId=seed-unit-maple-7/);
    await expect(page.getByRole('heading', { name: 'Rohan Das', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Run screening', exact: true })).toBeDisabled();
    await expect(
      page.getByRole('link', { name: 'Maple Court · Unit 3A', exact: true }),
    ).toHaveAttribute(
      'href',
      '/properties/seed-property-maple/applications?unit=seed-unit-maple-7',
    );
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    // The title arrives after the page itself.
    await expect(page).toHaveTitle(/\S/);
    const reviewAccessibility = (await new AxeBuilder({ page }).analyze()).violations;
    const applicantSearch = page.getByRole('searchbox', { name: 'Search applicants or units' });
    await applicantSearch.pressSequentially('zz-no-match-ux', { delay: 30 });
    await applicantSearch.press('Enter');
    await expect(page).toHaveURL(/q=zz-no-match-ux/);
    // The applicant list is collapsed on mobile; the selected-review state remains visible.
    await expect(
      page.getByRole('heading', { name: 'Applicant unavailable in this view' }),
    ).toBeVisible();
    await expect(page.locator('a[href*="applicant=seed-application-rohan"]')).toHaveCount(0);
    await page.getByRole('link', { name: 'Clear filters', exact: true }).first().click();
    await expect(page).toHaveURL(/unitId=seed-unit-maple-7/);
    await page.goto('/applications?applicant=unavailable-applicant');
    await expect(
      page.getByRole('heading', { name: 'Applicant unavailable in this view' }),
    ).toBeVisible();
    await page.goto('/applications?applicant=seed-application-nina#selected-applicant');
    await page.getByRole('combobox', { name: 'Decision reason' }).selectOption('criteria-met');
    await expect(page.getByRole('button', { name: 'Approve', exact: true })).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Decline', exact: true })).toBeDisabled();
    await page
      .getByRole('combobox', { name: 'Decision reason' })
      .selectOption('credit-below-criteria');
    await expect(page.getByRole('button', { name: 'Approve', exact: true })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Decline', exact: true })).toBeEnabled();
    // Report accessibility after the functional checks so a styling defect cannot hide them.
    expect(reviewAccessibility).toEqual([]);
  });
}
