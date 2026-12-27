import { expect, test, type Page } from '@playwright/test';

// A check that came in by mail: recorded on the lease, seen by the tenant, put right and removed
// again, so that the seed is as it was. Runs against a throwaway seeded database only.
test.describe.configure({ timeout: 90_000 });

const lease = '/leases/seed-lease-maple-11';
const people = {
  manager: ['jordan.mills@rocketrental.example', 'JordanDemo#2026', /\/dashboard$/],
  tenant: ['alex.rivera@email.com', 'AlexDemo#2026', /\/home$/],
} as const;

async function signIn(page: Page, who: keyof typeof people) {
  const [email, password, landing] = people[who];
  await page.goto('/sign-in');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(landing);
}
const fits = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

for (const width of [1440, 390])
  test(`a payment is recorded, put right and removed at ${width}px`, async ({ page, browser }) => {
    const viewport = { width, height: width === 390 ? 844 : 1000 };
    await page.setViewportSize(viewport);
    await signIn(page, 'manager');
    await page.goto(`${lease}?tab=payments`);
    const before = await page.getByTestId('balance').textContent();
    await page.getByRole('link', { name: 'Record payment', exact: true }).click();
    const form = page.getByRole('dialog', { name: 'Record payment' });
    await expect(form.getByTestId('dialog-lease')).toContainText('Alex Rivera');
    // Nothing is saved without saying how it was paid.
    await form.getByLabel('Amount').fill('21.50');
    await form.getByRole('button', { name: 'Save payment' }).click();
    await expect(form.getByText('Choose how it was paid.')).toBeVisible();
    await form.getByRole('radio', { name: 'Check', exact: true }).check();
    await form.getByLabel(/^Check number/).fill('1042');
    await form.getByLabel(/^Note/).fill('Left at the office');
    expect(await fits(page)).toBe(true);
    await form.getByRole('button', { name: 'Save payment' }).click();
    await expect(page.getByText('Payment recorded', { exact: true })).toBeVisible();
    await expect(form).toHaveCount(0);
    await expect(page.getByTestId('balance')).not.toHaveText(before!);
    // Reloading does not open the form again; asking for it does.
    await page.reload();
    await expect(page.getByTestId('balance')).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    for (let i = 0; i < 2; i++) {
      await page.getByRole('link', { name: 'Record payment', exact: true }).click();
      await form.getByRole('button', { name: 'Cancel' }).click();
      await expect(form).toHaveCount(0);
      await expect(page).toHaveURL(`${lease}?tab=payments`);
    }

    const history = page.getByText(/^Payment history/);
    await history.click();
    const row = page.getByRole('listitem').filter({ hasText: 'Check 1042' });
    await expect(row).toContainText('Left at the office');
    expect(await fits(page)).toBe(true);

    // The tenant sees how it was paid, and never the manager's note.
    const portal = await browser.newPage({ viewport });
    await signIn(portal, 'tenant');
    await portal.goto('/pay');
    await expect(portal.getByText('Check 1042').first()).toBeAttached();
    await expect(portal.getByText('Left at the office')).toHaveCount(0);
    await portal.close();

    await row.getByRole('button', { name: /^More about Check 1042/ }).click();
    await row.getByRole('button', { name: 'Edit', exact: true }).click();
    const edit = page.getByRole('dialog', { name: 'Edit payment' });
    await expect(edit.getByLabel('Amount')).toHaveValue('21.50');
    await expect(edit.getByRole('radio', { name: 'Check', exact: true })).toBeChecked();
    await edit.getByLabel('Amount').fill('22.00');
    await edit.getByRole('radio', { name: 'Zelle' }).check();
    await edit.getByRole('button', { name: 'Save payment' }).click();
    await expect(page.getByText('Payment saved', { exact: true })).toBeVisible();
    const changed = page.getByRole('listitem').filter({ hasText: '$22.00' });
    await expect(changed).toContainText('Zelle');
    await expect(changed).toContainText('Left at the office');

    await changed.getByRole('button', { name: /^More about Zelle/ }).click();
    await changed.getByRole('button', { name: 'Edit', exact: true }).click();
    await edit.getByRole('button', { name: 'Remove' }).click();
    await page
      .getByRole('dialog', { name: 'Remove this payment?' })
      .getByRole('button', { name: 'Remove' })
      .click();
    await expect(page.getByText('Payment removed', { exact: true })).toBeVisible();
    await expect(page.getByTestId('balance')).toHaveText(before!);

    // The lease keeps what was changed, and who did it.
    await page.goto(`${lease}?tab=activity`);
    for (const text of [
      /^Payment removed: \$22\.00 · Zelle/,
      /^Payment changed: \$21\.50 · Check 1042/,
    ])
      await expect(page.getByRole('listitem').filter({ hasText: text }).first()).toContainText(
        'Jordan Mills',
      );
  });
