import { expect, test, type Page } from '@playwright/test';
import { connect } from '../../src/lib/db/connect';
import { needsThrowawayDatabase } from '../throwaway-database';

// A lease that was entered four months late: its rent is added, lowered, waived and put back, also the
// rent that is still to come. What comes on top is added by hand, while it runs and once it is over.
// Runs against a throwaway seeded database only.
test.describe.configure({ timeout: 120_000 });

const db = connect();
const organizationId = 'seed-rocket-rental';
const number = { startsWith: 'LATE-' };
const today = new Date();
const month = (offset: number) =>
  new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + offset, 1));
const name = (offset: number) =>
  month(offset).toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' });
/** A day from today on, as a date field takes it and as the ledger says it. */
const ahead = (days: number) => {
  const date = new Date(Date.now() + days * 86_400_000);
  const says = { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' } as const;
  return { typed: date.toISOString().slice(0, 10), says: date.toLocaleDateString('en-US', says) };
};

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
    const said = async (text: string) => {
      const toast = page.getByRole('status').filter({ hasText: text });
      await toast.getByRole('button', { name: 'Dismiss' }).click();
      // The next one says the same.
      await expect(toast).toHaveCount(0);
    };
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

    // Somebody who asked for time isn't late until then.
    form = await edit(rent);
    await form.getByLabel(/^Pay by/).fill(ahead(20).typed);
    await form.getByRole('button', { name: 'Save' }).click();
    await said('Charge saved');
    await expect(row(rent)).toContainText(`Pay by ${ahead(20).says}`);
    await expect(row(rent)).toHaveAttribute('data-status', 'DUE');

    // Rent that is still to come can be changed ahead.
    const next = `${name(1)} rent`;
    form = await edit(next);
    await form.getByRole('textbox', { name: 'Amount' }).fill('900');
    await form.getByRole('button', { name: 'Save' }).click();
    await said('Charge saved');
    await expect(row(next)).toContainText('Was $1,200.00');
    await expect(row(next)).toContainText('$900.00');

    // What comes on top says what it is for.
    const add = async () => {
      await page.getByRole('button', { name: 'Add charge' }).click();
      return page.getByRole('dialog', { name: 'Add charge' });
    };
    form = await add();
    await form.getByRole('textbox', { name: 'Amount' }).fill('75');
    await form.getByRole('button', { name: 'Add charge' }).click();
    await expect(form.getByText('Say what it is for.')).toBeVisible();
    await form.getByRole('textbox', { name: 'Description' }).fill('Lost key');
    expect(await fits(page)).toBe(true);
    await form.getByRole('button', { name: 'Add charge' }).click();
    await said('Charge added');
    await expect(row('Lost key')).toContainText('$75.00');

    // All of it can be put right, or it goes altogether.
    form = await edit('Lost key');
    await form.getByLabel('Type').selectOption('Rent');
    await form.getByLabel('Due').fill(ahead(3).typed);
    await form.getByRole('textbox', { name: /^Description/ }).fill('Garage');
    await form.getByRole('textbox', { name: 'Amount' }).fill('80');
    expect(await fits(page)).toBe(true);
    await form.getByRole('button', { name: 'Save' }).click();
    await said('Charge saved');
    await expect(row('Garage')).toContainText(`Rent · Due ${ahead(3).says}`);
    await expect(row('Garage')).toContainText('$80.00');
    form = await edit('Garage');
    await form.getByRole('button', { name: 'Remove' }).click();
    await page
      .getByRole('dialog', { name: 'Remove this charge?' })
      .getByRole('button', { name: 'Remove' })
      .click();
    await said('Charge removed');
    await expect(page.getByRole('button', { name: /^Details for Garage/ })).toHaveCount(0);

    // The lease keeps who did what, and why.
    await page.goto(`/leases/${leaseId}?tab=activity`);
    for (const text of [
      `${rent} changed: $1,200.00 → $1,000.00`,
      `${rent} waived: $1,000.00`,
      `${rent} changed: Pay by ${ahead(20).says}`,
      `${next} changed: $1,200.00 → $900.00`,
      'Lost key added: $75.00',
      'Lost key changed: $75.00 → $80.00 · Lost key → Garage · Fee → Rent',
      'Garage removed: $80.00',
      'Rent added for ',
    ])
      await expect(row(text)).toContainText('Jordan Mills');
    await expect(row(`${rent} changed: $1,200.00`)).toContainText('Heating was out');

    // They have left, and something is broken.
    await db.lease.update({
      where: { id: leaseId },
      data: { status: 'ENDED', moveOutDate: new Date(month(0).getTime() - 86_400_000) },
    });
    const { unitId } = await db.lease.findUniqueOrThrow({ where: { id: leaseId } });
    await page.goto(`/properties/seed-property-maple/payments?unit=${unitId}`);
    form = await add();
    await expect(form.getByTestId('dialog-lease')).toContainText('Erin Late');
    await form.getByRole('textbox', { name: 'Description' }).fill('Broken door');
    await form.getByRole('textbox', { name: 'Amount' }).fill('240');
    await form.getByRole('button', { name: 'Add charge' }).click();
    await said('Charge added');
    await page.goto(`/leases/${leaseId}?tab=payments`);
    await expect(row('Broken door')).toContainText('$240.00');
    await expect(balance).toHaveText('$240.00');
    expect(await fits(page)).toBe(true);
  });
