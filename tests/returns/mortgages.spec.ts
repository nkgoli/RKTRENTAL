import { expect, test, type Page } from '@playwright/test';

// A loan that is entered, put right and removed again, so that the seed is as it was.
test.describe.configure({ timeout: 90_000 });

const property = 'seed-property-elm';
const report = `/returns?property=${property}`;

async function signIn(page: Page) {
  await page.goto('/sign-in');
  await page.getByLabel('Email address').fill('jordan.mills@rocketrental.example');
  await page.getByLabel('Password').fill('JordanDemo#2026');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}
const fits = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
const cashFlow = (page: Page) => page.getByRole('article').filter({ hasText: /^Cash flow/ });
const dollars = async (page: Page) =>
  Number(/-?\$[\d,]+/.exec((await cashFlow(page).textContent())!)![0].replace(/[$,]/g, ''));

for (const width of [1280, 390])
  test(`a mortgage is entered, put right and removed at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await signIn(page);
    await page.goto(report);
    const before = await dollars(page);

    await page.getByRole('button', { name: '+ Add mortgage' }).click();
    const form = page.getByRole('dialog', { name: 'Add mortgage' });
    await form.getByRole('button', { name: 'Add mortgage' }).click();
    await expect(form.getByText('Enter an amount, like 1,850.00.')).toBeVisible();
    await expect(form.getByLabel('Monthly payment')).toBeFocused();
    expect(await fits(page)).toBe(true);
    await form.getByLabel('Monthly payment').fill('1,000');
    await form.getByLabel(/^Lender/).fill('Second Lender');
    const month = new Date().toISOString().slice(0, 7);
    await form.getByLabel('First payment').fill(`${month}-01`);
    await form.getByRole('button', { name: 'Add mortgage' }).click();
    await expect(page.getByText('Mortgage added', { exact: true })).toBeVisible();
    // Only the one that is due by now.
    await expect.poll(() => dollars(page)).toBe(before - 1000);
    const row = page.getByRole('listitem').filter({ hasText: 'Second Lender' });
    await expect(row).toContainText('$1,000.00 a month');
    expect(await fits(page)).toBe(true);

    // The property's own page has it as well, and so has the comparison.
    await page.goto(`/properties/${property}/returns`);
    await expect(row).toContainText('$1,000.00 a month');
    await page.goto(`/roi-analysis?property=${property}&view=actual&period=MTD`);
    await expect(page.getByRole('row', { name: /^Debt service/ })).toContainText('$1,400');

    await page.goto(report);
    await row.getByRole('button', { name: /^Edit/ }).click();
    const edit = page.getByRole('dialog', { name: 'Edit mortgage' });
    await expect(edit.getByLabel('Monthly payment')).toHaveValue('1,000.00');
    await edit.getByLabel('Monthly payment').fill('1250.50');
    await edit.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('Mortgage saved', { exact: true })).toBeVisible();
    await expect(row).toContainText('$1,250.50 a month');

    await row.getByRole('button', { name: /^Edit/ }).click();
    await edit.getByRole('button', { name: 'Remove' }).click();
    await page
      .getByRole('dialog', { name: 'Remove this mortgage?' })
      .getByRole('button', { name: 'Remove' })
      .click();
    await expect(page.getByText('Mortgage removed', { exact: true })).toBeVisible();
    await expect(row).toHaveCount(0);
    await expect.poll(() => dollars(page)).toBe(before);
  });

test('a link opens the form once', async ({ page }) => {
  await signIn(page);
  await page.goto(`${report}&mortgage=new#mortgages`);
  const form = page.getByRole('dialog', { name: 'Add mortgage' });
  await expect(form).toContainText('18 Elm Street');
  await form.getByRole('button', { name: 'Cancel' }).click();
  await expect(form).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`property=${property}#mortgages$`));
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Mortgage', exact: true })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});
