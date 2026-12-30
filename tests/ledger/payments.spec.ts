import { expect, test, type Page } from '@playwright/test';
import { days, undoSamplePayments } from '../support/sample-lease';

const managerEmail = 'jordan.mills@rocketrental.example';
const managerPassword = process.env.ROCKETRENTAL_DEMO_MANAGER_PASSWORD ?? 'JordanDemo#2026';

test.afterAll(undoSamplePayments);

async function signIn(page: Page) {
  await page.goto('/sign-in');
  await page.getByLabel('Email address').fill(managerEmail);
  await page.getByLabel('Password').fill(managerPassword);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

test('manager reviews the rent roll, records a payment and applies a late fee', async ({
  page,
}) => {
  await signIn(page);
  await page.goto('/payments');
  await expect(page.getByRole('heading', { name: 'Payments', level: 1 })).toBeVisible();
  await expect(page.locator('.summary-band .eyebrow', { hasText: /^Collected · / })).toBeVisible();
  for (const label of ['Outstanding', 'Late'])
    await expect(
      page.locator('.summary-stat-label', { hasText: new RegExp(`^${label}$`) }),
    ).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Rent roll' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Owner payouts' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Collection tools' })).toHaveCount(0);
  await expect(page.locator('tbody tr').first()).toBeVisible();
  await page.screenshot({ path: 'test-results/payments-overview.png', fullPage: true });

  // The sample tenant has paid last month in full; the row leads to the payments of that lease.
  await page.goto(`/payments?month=${days.month(-1)}`);
  const alex = page.locator('tbody tr', { hasText: 'Alex Rivera' });
  await expect(alex.locator('.badge', { hasText: 'Paid' })).toBeVisible();
  await expect(alex.getByRole('link', { name: 'Alex Rivera' })).toHaveAttribute(
    'href',
    '/leases/seed-lease-maple-11?tab=payments',
  );

  // Record a partial offline payment against a lease that is late with that month.
  const late = page
    .locator('tbody tr', { has: page.locator('.badge', { hasText: 'Late' }) })
    .first();
  const tenant = (await late.locator('strong').first().innerText()).trim();
  await late.getByRole('link', { name: 'Record payment' }).click();
  await expect(page.getByRole('heading', { name: 'Record payment' })).toBeVisible();
  await page.getByLabel('Amount').fill('100.00');
  await page.getByRole('radio', { name: 'Cash', exact: true }).check();
  await page.getByRole('button', { name: 'Save payment' }).click();
  await expect(page.getByText('Payment recorded', { exact: true })).toBeVisible();
  await expect(page.locator('tbody tr', { hasText: tenant }).getByText('owed')).toBeVisible();
  await page.screenshot({ path: 'test-results/payments-recorded.png', fullPage: true });

  // Apply a late fee to a lease still past its grace period.
  const feeRow = page
    .locator('tbody tr', {
      has: page.getByRole('button', { name: 'Add late fee', includeHidden: true }),
    })
    .first();
  const feeTenant = (await feeRow.locator('strong').first().innerText()).trim();
  const actions = `Actions for ${feeTenant}`;
  await feeRow.getByRole('button', { name: actions }).click();
  await feeRow.getByRole('button', { name: 'Add late fee' }).click();
  await page
    .getByRole('dialog', { name: `Add late fee for ${feeTenant}?` })
    .getByRole('button', { name: 'Add late fee' })
    .click();
  await expect(page.getByText('Late fee added to the tenant ledger.')).toBeVisible();
  const after = page.locator('tbody tr', { hasText: feeTenant });
  await after.getByRole('button', { name: actions }).click();
  await expect(after.getByText('Late fee applied')).toBeVisible();
  await expect(after.getByRole('button', { name: 'Add late fee' })).toHaveCount(0);
  await page.screenshot({ path: 'test-results/payments-late-fee.png', fullPage: true });
});

test('payments requires a manager session', async ({ page }) => {
  await page.goto('/payments');
  await expect(page).toHaveURL(/\/sign-in/);
});
