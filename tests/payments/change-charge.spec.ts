import { PrismaClient } from '@prisma/client';
import { expect, test, type Page } from '@playwright/test';
import { needsThrowawayDatabase } from '../throwaway-database';

// A lease that was entered four months late: its rent is added, lowered, waived and put back. Runs
// against a throwaway seeded database only.
test.describe.configure({ timeout: 90_000 });

const db = new PrismaClient();
const organizationId = 'seed-rocket-rental';
const number = { startsWith: 'LATE-' };
const today = new Date();
const month = (offset: number) =>
  new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + offset, 1));
const name = (offset: number) =>
  month(offset).toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' });

async function clear() {
  const where = { organizationId, unit: { number } };
  await db.charge.deleteMany({ where: { organizationId, lease: { unit: { number } } } });
  await db.lease.deleteMany({ where });
  await db.unit.deleteMany({ where: { organizationId, number } });
  await db.tenant.deleteMany({ where: { organizationId, name: 'Erin Late' } });
}
/** $1,200 a month since four months ago, and nobody has paid or been charged. */
async function enterLate(width: number) {
  const tenant = await db.tenant.create({ data: { organizationId, name: 'Erin Late' } });
  const unit = await db.unit.create({
    data: {
      organizationId,
      propertyId: 'seed-property-maple',
      number: `LATE-${width}`,
      status: 'OCCUPIED',
    },
  });
  const lease = await db.lease.create({
    data: {
      organizationId,
      unitId: unit.id,
      startDate: month(-4),
      endDate: new Date(month(8).getTime() - 86_400_000),
      monthlyRent: '1200.00',
      deposit: '0',
      lateFee: '50.00',
      graceDays: 5,
      status: 'ACTIVE',
      tenants: { create: { tenantId: tenant.id, isPrimary: true } },
    },
  });
  return lease.id;
}
const fits = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

test.beforeEach(async () => {
  needsThrowawayDatabase();
  await clear();
});
test.afterAll(async () => {
  await clear();
  await db.$disconnect();
});

for (const width of [1440, 390])
  test(`a manager adds, lowers and waives rent at ${width}px`, async ({ page }) => {
    const leaseId = await enterLate(width);
    await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
    await page.goto('/sign-in');
    await page.getByLabel('Email address').fill('jordan.mills@rocketrental.example');
    await page.getByLabel('Password').fill('JordanDemo#2026');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/dashboard$/);

    const balance = page.getByTestId('balance');
    const said = (text: string) => expect(page.getByText(text, { exact: true })).toBeVisible();
    const row = (text: string) => page.getByRole('listitem').filter({ hasText: text }).first();
    const edit = async (charge: string) => {
      await page.getByRole('button', { name: new RegExp(`^Details for ${charge}`) }).click();
      await page
        .getByRole('dialog', { name: charge })
        .getByRole('button', { name: 'Edit' })
        .click();
      return page.getByRole('dialog', { name: 'Edit charge' });
    };

    // Only this month is on the ledger, until somebody says otherwise.
    await page.goto(`/leases/${leaseId}?tab=payments`);
    await expect(balance).toHaveText('$1,200.00');
    await page.getByRole('button', { name: 'Add earlier rent' }).click();
    const earlier = page.getByRole('dialog', { name: 'Add earlier rent?' });
    await expect(earlier.getByText(/^Adds \$4,800\.00 for /)).toBeVisible();
    expect(await fits(page)).toBe(true);
    await earlier.getByRole('button', { name: 'Add rent' }).click();
    await said('Rent added');
    await expect(balance).toHaveText('$6,000.00');
    await expect(page.getByRole('button', { name: 'Add earlier rent' })).toHaveCount(0);

    const rent = `${name(0)} rent`;
    let form = await edit(rent);
    await form.getByRole('textbox', { name: 'Amount' }).fill('1000');
    await form.getByRole('textbox', { name: /^Reason/ }).fill('Heating was out');
    expect(await fits(page)).toBe(true);
    await form.getByRole('button', { name: 'Save' }).click();
    await said('Charge saved');
    await expect(balance).toHaveText('$5,800.00');

    form = await edit(rent);
    await expect(form.getByText('Was $1,200.00')).toBeVisible();
    await form.getByRole('button', { name: 'Waive' }).click();
    const question = page.getByRole('dialog', { name: 'Waive this charge?' });
    await question.getByRole('button', { name: 'Waive' }).click();
    await said('Charge waived');
    await expect(balance).toHaveText('$4,800.00');
    await expect(row(rent)).toContainText('Waived');
    await expect(row(rent)).toContainText('Was $1,200.00');

    // The months before are still owed, so they are late on the list of this month's rent.
    const listed = page.locator(`tr[data-lease="${leaseId}"]`);
    await page.goto('/payments?filter=late');
    await expect(listed).toContainText('$4,800 owed');
    await expect(listed).toContainText('Late');
    // Without them nothing is, and it isn't called paid.
    const before = { leaseId, dueDate: { lt: month(0) } };
    await db.charge.updateMany({ where: before, data: { amount: 0, originalAmount: 1200 } });
    await page.goto('/payments?filter=paid&size=100');
    await expect(listed).toContainText('Waived');

    // On the full ledger it can come back.
    await page.goto(`/leases/${leaseId}/ledger`);
    form = await edit(rent);
    await form.getByRole('textbox', { name: 'Amount' }).fill('1200');
    await form.getByRole('button', { name: 'Save' }).click();
    await said('Charge saved');
    await expect(row(rent)).not.toContainText('Was ');
    expect(await fits(page)).toBe(true);

    // What was added by hand can go altogether.
    await db.charge.create({
      data: {
        organizationId,
        leaseId,
        kind: 'OTHER',
        amount: '75.00',
        dueDate: month(0),
        description: 'Lost key',
      },
    });
    await page.reload();
    form = await edit('Lost key');
    await form.getByRole('button', { name: 'Remove' }).click();
    await page
      .getByRole('dialog', { name: 'Remove this charge?' })
      .getByRole('button', { name: 'Remove' })
      .click();
    await said('Charge removed');
    await expect(page.getByRole('button', { name: /^Details for Lost key/ })).toHaveCount(0);

    // The lease keeps who did what, and why.
    await page.goto(`/leases/${leaseId}?tab=activity`);
    for (const text of [
      `${rent} changed: $1,200.00 → $1,000.00`,
      `${rent} waived: $1,000.00`,
      'Lost key removed: $75.00',
      'Rent added for ',
    ])
      await expect(row(text)).toContainText('Jordan Mills');
    await expect(row(`${rent} changed: $1,200.00`)).toContainText('Heating was out');
  });
