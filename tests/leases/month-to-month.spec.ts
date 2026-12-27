import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import type { Prisma } from '@prisma/client';
import { hashPassword } from '../../src/lib/auth/password';
import { connect } from '../../src/lib/db/connect';
import { createHome } from '../db/home';
import { fits, openLease, seen, signInTo } from '../lease-create/editor';

/** Leases that go on after their end date: kept, charged, renewed and ended. */

const client = connect();
test.afterAll(() => client.$disconnect());

const PASSWORD = { manager: 'MorganDemo#2026', tenant: 'TomDemo#2026' };
const now = new Date();
/** A day of the month so many months from this one; day 0 is the last of the month before. */
const day = (months: number, date = 1) =>
  new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + months, date));
const text = (date: Date, options: Intl.DateTimeFormatOptions) =>
  date.toLocaleDateString('en-US', { timeZone: 'UTC', ...options });
const short = (date: Date) => text(date, { month: 'short', day: 'numeric', year: 'numeric' });
const month = (months: number) => text(day(months), { month: 'long', year: 'numeric' });
const input = (date: Date) => date.toISOString().slice(0, 10);
/** "October – November 2026", or both years where they are not the same. */
const range = (from: number, until: number) =>
  day(from).getUTCFullYear() === day(until).getUTCFullYear()
    ? `${text(day(from), { month: 'long' })} – ${month(until)}`
    : `${month(from)} – ${month(until)}`;

/** A year at $1,850 that was over three months ago, and paid to its end. */
async function office(terms: Partial<Prisma.LeaseUncheckedCreateInput> = {}) {
  const { organizationId, account, tenant, unit } = await createHome(client);
  const manager = await client.user.create({
    data: {
      organizationId,
      role: 'MANAGER',
      name: 'Morgan Manager',
      email: `morgan-${randomUUID()}@example.test`,
      passwordHash: await hashPassword(PASSWORD.manager),
    },
  });
  await client.user.update({
    where: { id: account.id },
    data: { passwordHash: await hashPassword(PASSWORD.tenant) },
  });
  await client.unit.update({ where: { id: unit.id }, data: { status: 'OCCUPIED' } });
  const lease = await client.lease.create({
    data: {
      organizationId,
      unitId: unit.id,
      startDate: day(-14),
      endDate: day(-2, 0),
      monthlyRent: '1850.00',
      deposit: '0',
      status: 'ACTIVE',
      eSignStatus: 'SIGNED',
      ...terms,
      tenants: { create: { tenantId: tenant.id, isPrimary: true } },
      payments: {
        create: { amount: '1850.00', status: 'SUCCEEDED', paidAt: day(-3, 2) },
      },
    },
  });
  return { manager, account, tenant, lease, page: `/leases/${lease.id}` };
}
const dialog = (page: Page, name: string) => page.getByRole('dialog', { name });

for (const width of [1440, 390])
  test(`a lease is kept month to month until they move out at ${width}px`, async ({
    page,
    browser,
  }) => {
    const viewport = { width, height: width === 390 ? 844 : 1000 };
    await page.setViewportSize(viewport);
    const h = await office();
    await signInTo(page, h.page, h.manager.email, PASSWORD.manager);
    const stopped = page.getByText(`No rent is charged after ${short(day(-2, 0))}`);
    await expect(stopped).toBeVisible();
    await fits(page);

    // This month is the first to be charged again, unless another one is chosen.
    await page.getByRole('button', { name: 'Keep month to month' }).click();
    const keep = dialog(page, 'Keep this lease month to month?');
    const from = keep.getByLabel('Rent from');
    await expect(from).toHaveValue(input(day(0)));
    await expect(from.getByRole('option')).toHaveText([month(-2), month(-1), month(0), month(1)]);
    await expect(keep).toContainText(`Adds $1,850.00 for ${month(0)}`);
    await fits(page);
    await seen(page);
    await keep.getByRole('button', { name: 'Keep month to month' }).click();
    await expect(page.getByText('Kept month to month', { exact: true })).toBeVisible();
    await expect(keep).toHaveCount(0);
    await expect(stopped).toHaveCount(0);
    await expect(page.getByText(`Month to month since ${short(day(-2))}`).first()).toBeVisible();

    // The two months before it can be added, now or later.
    const missing = page.getByText(`${range(-2, -1)} not charged`);
    await expect(missing).toBeVisible();
    await fits(page);
    await page.goto(`${h.page}?tab=payments`);
    await expect(page.getByTestId('balance')).toHaveText('$1,850.00');
    await page.getByRole('button', { name: 'Add rent' }).click();
    const add = dialog(page, 'Add missing rent?');
    await expect(add).toContainText(`Adds $3,700.00 for ${range(-2, -1)}`);
    await seen(page);
    await add.getByRole('button', { name: 'Add rent' }).click();
    await expect(page.getByText('Rent added', { exact: true })).toBeVisible();
    await expect(missing).toHaveCount(0);
    await expect(page.getByTestId('balance')).toHaveText('$5,550.00');

    const portal = await browser.newPage({ viewport });
    await signInTo(portal, '/lease', h.account.email, PASSWORD.tenant);
    await expect(portal.getByText(`Since ${short(day(-2))}`)).toBeVisible();
    await portal.goto('/pay');
    await expect(portal.getByRole('region', { name: 'Balance' })).toContainText('$5,550');
    await portal.close();

    // They left on the 10th of last month, and nobody said so until now: they pay for those days.
    await page.goto(`/tenants/${h.tenant.id}`);
    await page.getByRole('button', { name: 'Record move-out' }).click();
    const out = dialog(page, 'Move Tom Tenant out?');
    const left = out.getByLabel('Moved out');
    await expect(left).toHaveValue(input(now));
    await left.fill(input(day(-1, 10)));
    await seen(page);
    await out.getByRole('button', { name: 'Record move-out' }).click();
    await expect(page.getByRole('button', { name: 'Record move-out' })).toHaveCount(0);
    await page.goto(`${h.page}?tab=payments`);
    const days = day(0, 0).getUTCDate();
    const owed = (1850 + Math.round((185_000 * 10) / days) / 100).toFixed(2);
    await expect(page.getByTestId('balance')).toHaveText(
      `$${owed.replace(/^(\d)(\d{3})/, '$1,$2')}`,
    );
    await page.goto(`${h.page}?tab=activity`);
    for (const line of ['Kept month to month, rent from', 'Rent added for'])
      await expect(page.getByRole('listitem').filter({ hasText: line })).toContainText(
        'Morgan Manager',
      );
  });

test('a renewal starts with the next rent, not months ago', async ({ page }) => {
  const h = await office({ term: 'FIXED_THEN_MONTHLY', monthlyFrom: day(0) });
  await signInTo(page, '/leases', h.manager.email, PASSWORD.manager);
  await openLease(page, `renew=${h.lease.id}&fresh=1`);
  await expect(page.getByText('The current lease is month to month')).toBeVisible();
  await expect(page.getByLabel('Starts')).toHaveValue(
    input(now.getUTCDate() === 1 ? day(0) : day(1)),
  );
});

test('a lease ends on the day that is given', async ({ page }) => {
  const h = await office();
  await signInTo(page, `${h.page}?tab=agreement`, h.manager.email, PASSWORD.manager);
  await page.getByRole('button', { name: 'Terminate lease' }).click();
  const end = dialog(page, 'Terminate this lease?');
  // It stopped with its end date, unless they stayed on.
  await expect(end.getByLabel('Last day')).toHaveValue(input(day(-2, 0)));
  await end.getByLabel('Last day').fill(input(day(-1, 5)));
  await end.getByRole('button', { name: 'Terminate lease' }).click();
  await expect(page.getByText('Lease terminated.')).toBeVisible();
  await page.goto(h.page);
  await expect(page.getByText(`${short(day(-1, 5))}`).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Keep month to month' })).toHaveCount(0);
});

test('a lease without an end has no end date to edit', async ({ page }) => {
  const h = await office({
    term: 'MONTHLY',
    startDate: day(-3),
    monthlyFrom: null,
    eSignStatus: 'NOT_SENT',
  });
  await signInTo(page, `${h.page}?tab=agreement`, h.manager.email, PASSWORD.manager);
  await page.getByRole('button', { name: 'Edit terms' }).click();
  const form = dialog(page, 'Edit terms');
  await expect(form.getByLabel('Starts')).toHaveValue(input(day(-3)));
  await expect(form.getByLabel('Ends')).toHaveCount(0);
  await form.getByLabel('Each month').fill('1900');
  await form.getByLabel('Counts from').selectOption({ label: 'The start' });
  await form.getByRole('button', { name: 'Save' }).click();
  // Four months, of which one is paid.
  await expect(form.getByText('Owed today: $5,550 → $5,750')).toBeVisible();
  await form.getByRole('button', { name: 'Confirm' }).click();
  await expect(page.getByText('Terms saved')).toBeVisible();
  const saved = await client.lease.findUniqueOrThrow({ where: { id: h.lease.id } });
  expect([saved.monthlyRent.toString(), saved.term, input(saved.endDate)]).toEqual([
    '1900',
    'MONTHLY',
    input(day(-2, 0)),
  ]);
});
