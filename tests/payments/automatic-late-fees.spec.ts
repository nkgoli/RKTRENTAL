import { expect, test } from '@playwright/test';
import { connect } from '../../src/lib/db/connect';
import { fits, seen, signInTo } from '../lease-create/editor';
import { DAY, day, dueOn, PASSWORD, rented, round, since, today } from './landlord';

/** Late fees that the app adds by itself: switched on, added, taken back, and told to the tenant. */

const client = connect();
test.afterAll(() => client.$disconnect());

const named = (date: Date) =>
  date.toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' });

test('late fees are switched on, added, and taken back when the rent was there in time', async ({
  page,
}) => {
  const due = dueOn(-9, -10, -11, -12);
  const { organizationId, leaseId, manager } = await rented(client, due);
  await signInTo(page, '/payments', manager, PASSWORD);
  await page.getByRole('link', { name: 'Payment settings' }).click();
  await expect(page).toHaveURL(/\/payments\/settings$/);
  const toggle = page.getByRole('switch', { name: 'Automatic late fees' });
  await expect(toggle).not.toBeChecked();
  const row = page.getByRole('row').filter({ hasText: 'Tess Tenant' });
  await expect(row).toContainText('3 days');
  await expect(row).toContainText('$75');
  await toggle.click();
  await expect(page.getByText('Automatic late fees are on')).toBeVisible();
  await expect(toggle).toBeChecked();
  await expect(page.getByText(/since [A-Z]/)).toBeVisible();
  for (const width of [1440, 820, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await seen(page);
    await fits(page);
  }

  // Rent that was late before that is left to the manager.
  const owes = async (amount: string) => {
    await page.goto(`/leases/${leaseId}?tab=payments`);
    await expect(page.getByTestId('balance')).toHaveText(amount);
  };
  const happened = async (what: RegExp) => {
    await page.goto(`/leases/${leaseId}?tab=activity`);
    await expect(page.getByRole('listitem').filter({ hasText: what })).toBeVisible();
  };
  await round(page);
  await owes('$1,850.00');
  await since(client, organizationId, day(-30));
  await round(page);
  await owes('$1,925.00');
  // Once, however often it looks.
  await round(page);
  await owes('$1,925.00');
  await happened(/late fee added automatically: \$75\.00/);

  // The check was in the mailbox the day after, and is only entered now.
  await owes('$1,925.00');
  await page.getByRole('link', { name: 'Record payment', exact: true }).click();
  const form = page.getByRole('dialog', { name: 'Record payment' });
  await form.getByLabel('Amount').fill('1850');
  await form.getByRole('radio', { name: 'Check', exact: true }).check();
  await form.getByLabel('Received').fill(new Date(due.getTime() + DAY).toISOString().slice(0, 10));
  await form.getByRole('button', { name: 'Save payment' }).click();
  await expect(page.getByText('Payment recorded', { exact: true })).toBeVisible();
  await expect(page.getByTestId('balance')).toHaveText('$0.00');
  await happened(/late fee removed: \$75\.00/);

  await page.goto('/payments/settings');
  await toggle.click();
  await expect(page.getByText('Automatic late fees are off')).toBeVisible();
  await page.reload();
  await expect(toggle).not.toBeChecked();
});

test('a tenant knows what late rent costs before it is late, and after', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const soon = dueOn(3, 2, 1, 0);
  const early = await rented(client, soon);
  await since(client, early.organizationId, day(-30));
  await signInTo(page, '/pay', early.tenant, PASSWORD);
  const lastDay = named(new Date(soon.getTime() + 3 * DAY));
  await expect(page.getByText(`$75 late fee after ${lastDay}`)).toBeVisible();
  await seen(page);
  await fits(page);

  await page.context().clearCookies();
  const due = dueOn(-9, -10, -11, -12);
  const late = await rented(client, due);
  await since(client, late.organizationId, day(-30));
  await signInTo(page, '/payments', late.manager, PASSWORD);
  await round(page);
  await page.context().clearCookies();
  await signInTo(page, '/pay', late.tenant, PASSWORD);
  const balance = page.getByRole('region', { name: 'Balance' });
  await expect(balance).toContainText('$1,925');
  await expect(balance.getByText('Late fee', { exact: true })).toBeVisible();
  // Once the next month has begun, its rent is on the ledger. It isn't due yet.
  await expect(balance.getByText(/^Another \$1,850 is due [A-Z][a-z]+ \d+$/)).toHaveCount(
    due.getUTCMonth() === today.getUTCMonth() ? 0 : 1,
  );
  await seen(page);
  await fits(page);
});
