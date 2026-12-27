import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { hashPassword } from '../../src/lib/auth/password';
import { connect } from '../../src/lib/db/connect';
import { createHome } from '../db/home';
import { fits, seen, signInTo } from '../lease-create/editor';

/** Emails that go out by themselves, as a sandbox has them: nothing leaves, each can be opened. */

const client = connect();
test.afterAll(() => client.$disconnect());

const PASSWORD = { manager: 'MorganDemo#2026', tenant: 'TomDemo#2026' };
const DAY = 86_400_000;
const widths = [1440, 820, 390];

/** In two days, or near it: rent can't be due after the 28th, and is announced for three days ahead. */
function soon() {
  const today = new Date(new Date().toISOString().slice(0, 10)).getTime();
  const days = [2, 1, 3, 0].map((away) => new Date(today + away * DAY));
  return days.find((date) => date.getUTCDate() <= 28)!;
}

/** A landlord per test, whose tenant pays rent soon and has reported a dripping tap. */
async function office() {
  const { organizationId, account, tenant, property, unit } = await createHome(client);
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
  const due = soon();
  await client.lease.create({
    data: {
      organizationId,
      unitId: unit.id,
      startDate: due,
      endDate: new Date(due.getTime() + 364 * DAY),
      rentDueDay: due.getUTCDate(),
      monthlyRent: '1850.00',
      deposit: '0',
      status: 'ACTIVE',
      tenants: { create: { tenantId: tenant.id, isPrimary: true } },
    },
  });
  const repair = await client.maintenanceRequest.create({
    data: {
      organizationId,
      propertyId: property.id,
      unitId: unit.id,
      tenantId: tenant.id,
      title: 'Dripping tap',
      description: 'The kitchen tap drips all night.',
    },
  });
  const day = due.toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' });
  return { organizationId, manager, account, tenant, repair, day };
}

const toggle = (page: Page, name: string) => page.getByRole('switch', { name, exact: true });
async function turn(page: Page, name: string, on: boolean) {
  await toggle(page, name).click();
  await expect(page.getByText(`${name} is ${on ? 'on' : 'off'}`)).toBeVisible();
  await expect(toggle(page, name)).toHaveAttribute('aria-checked', String(on));
}
async function setStatus(page: Page, repairId: string, status: string) {
  await page.goto(`/maintenance/${repairId}/edit`);
  await page.getByRole('combobox', { name: 'Status', exact: true }).selectOption(status);
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('All changes saved')).toBeVisible();
}

test('a manager turns emails on and sees what goes out', async ({ page }) => {
  const { manager, tenant, repair, day } = await office();
  await signInTo(page, '/notifications', manager.email, PASSWORD.manager);
  await page
    .getByRole('navigation', { name: 'Reminders' })
    .getByRole('link', { name: 'Automatic' })
    .click();
  await expect(page).toHaveURL(/\/notifications\/automatic$/);
  await expect(page.getByRole('switch', { checked: true })).toHaveCount(0);
  await expect(page.getByText('No emails yet')).toBeVisible();

  // What each of them looks like, before anybody gets it.
  for (const [name, heading] of [
    ['Rent due', /^Rent is due /],
    ['Rent late', 'Your rent is late'],
    ['Repair updates', 'Your repair is scheduled'],
    ['Lease ending', /^Your lease ends /],
  ] as const) {
    await page.getByRole('button', { name: `Preview ${name.toLowerCase()}` }).click();
    const example = page.getByRole('dialog', { name });
    await expect(
      example.frameLocator('iframe').getByRole('heading', { name: heading }),
    ).toBeVisible();
    await example.getByRole('button', { name: /close/i }).click();
    await expect(example).toBeHidden();
  }

  await turn(page, 'Rent due', true);
  const history = page.getByRole('region', { name: 'History' });
  const row = (subject: string) => history.getByRole('row').filter({ hasText: subject });
  const rent = `Rent for Test Oaks · Unit 1 is due ${day}`;
  await expect(row(rent)).toContainText(tenant.name);

  await turn(page, 'Repair updates', true);
  await setStatus(page, repair.id, 'IN_PROGRESS');
  // It is written once the change has its answer, so it can be a moment behind.
  await expect(async () => {
    await page.goto('/notifications/automatic');
    await expect(row('Repair in progress: Dripping tap')).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 15_000 });
  // The one that was sent before stays where it was, and nobody gets it twice.
  await expect(row(rent)).toHaveCount(1);
  await expect(toggle(page, 'Rent due')).toBeChecked();

  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    await seen(page);
    await fits(page);
  }

  const [mail] = await Promise.all([
    page.waitForEvent('popup'),
    row(rent)
      .getByRole('link', { name: `View email to ${tenant.name}` })
      .click(),
  ]);
  await expect(mail.getByRole('heading', { level: 1 })).toHaveText(rent);
  const email = mail.frameLocator('iframe');
  await expect(email.getByText('$1,850')).toBeVisible();
  await expect(email.getByRole('link', { name: 'Pay rent' })).toHaveAttribute('href', /\/pay$/);

  await turn(page, 'Rent due', false);
  await page.reload();
  await expect(toggle(page, 'Rent due')).not.toBeChecked();
  await expect(toggle(page, 'Repair updates')).toBeChecked();
});

test('a tenant turns their emails off, and on again', async ({ page, browser }) => {
  const { organizationId, manager, account, repair } = await office();
  await signInTo(page, '/notifications/automatic', manager.email, PASSWORD.manager);
  await turn(page, 'Repair updates', true);

  const phone = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const theirs = await phone.newPage();
  await signInTo(theirs, '/home', account.email, PASSWORD.tenant);
  const notices = async (on: boolean) => {
    await theirs.reload();
    await theirs.getByRole('button', { name: /^Account menu/ }).click();
    await expect(toggle(theirs, 'Email notices')).toBeChecked({ checked: on });
  };
  const saved = () =>
    client.user.findUniqueOrThrow({
      where: { id: account.id },
      select: { emailNotificationsEnabled: true },
    });
  await notices(true);
  await seen(theirs);
  await fits(theirs);
  await toggle(theirs, 'Email notices').click();
  await expect.poll(saved).toEqual({ emailNotificationsEnabled: false });
  await setStatus(page, repair.id, 'ASSIGNED');

  // Still signed in: it is a choice, not a new login.
  await notices(false);
  await toggle(theirs, 'Email notices').click();
  await expect.poll(saved).toEqual({ emailNotificationsEnabled: true });
  await setStatus(page, repair.id, 'DONE');
  const subjects = async () =>
    (await client.emailDelivery.findMany({ where: { organizationId } })).map(
      ({ subject }) => subject,
    );
  await expect.poll(subjects).toEqual(['Repair done: Dripping tap']);
  await phone.close();
});
