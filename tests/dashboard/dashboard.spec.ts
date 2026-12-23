import { expect, test } from '@playwright/test';

const managerEmail = 'jordan.mills@rocketrental.example';
const managerPassword = process.env.ROCKETRENTAL_DEMO_MANAGER_PASSWORD ?? 'JordanDemo#2026';

test('manager dashboard shows live portfolio data and opens an expiring lease', async (
  { page },
  testInfo,
) => {
  await page.goto('/sign-in');
  await page.getByLabel('Email address').fill(managerEmail);
  await page.getByLabel('Password').fill(managerPassword);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByRole('heading', { name: /^Good \w+, Jordan$/, level: 1 })).toBeVisible();
  const board = page.getByRole('region', { name: 'Manager dashboard' });
  await expect(board.getByRole('region', { name: 'Rent collection' })).toContainText(
    /collected of \$[\d,]+ due this month/,
  );
  await expect(board.getByRole('region', { name: 'Occupancy by property' })).toContainText(
    'Maple Court',
  );
  await expect(board.getByRole('region', { name: 'Collection history' })).toBeVisible();
  await expect(board.getByRole('region', { name: 'Recent activity' })).toBeVisible();
  await expect(
    board
      .getByRole('region', { name: 'Needs you today' })
      .getByRole('heading', { name: '4 open applications' }),
  ).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath('dashboard-after-sign-in.png'),
    fullPage: true,
  });

  // Leases that are past their end first, then those with days left, soonest first.
  const renewals = board.getByRole('region', { name: 'Renewals ahead' }).getByRole('listitem');
  const days = (await renewals.allTextContents()).map((row) =>
    /Ended \w+ \d+/.test(row) ? -1 : row.includes('Ends today') ? 0 : parseInt(/\d+ days?/.exec(row)![0]),
  );
  expect(days.length).toBeGreaterThan(0);
  expect(days).toEqual([...days].sort((a, b) => a - b));
  await renewals.first().getByRole('link').first().click();
  await expect(page).toHaveURL(/\/leases\/seed-lease-[\w-]+$/);
  await expect(page.getByRole('heading', { name: /^.+ · (Unit|Townhome) \w+$/, level: 1 })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Lease summary' })).toContainText('Active');
  await page.screenshot({
    path: testInfo.outputPath('expiring-lease-detail.png'),
    fullPage: true,
  });
});

test('dashboard requires a signed-in manager', async ({ page }) => {
  await page.goto('/dashboard');
  await expect(page).toHaveURL(/\/sign-in/);
});

