import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { expect, test, type Page } from '@playwright/test';
import { choosePassword, desktop, device, openEmail, phone } from '../auth/by-email';
import { office, PASSWORD } from '../homes/office';
import { fits, seen, signInTo } from '../lease-create/editor';

/** Somebody helps a landlord: from the invite to the day they leave. */
const db = new PrismaClient();
test.afterAll(() => db.$disconnect());

const beside = (page: Page, name: string) => page.getByRole('complementary', { name });
const tile = (page: Page, name: RegExp) => page.getByRole('link', { name });
/** As a person sees it, and as an accessibility check does. */
async function check(page: Page) {
  for (const size of [phone, desktop]) {
    await page.setViewportSize(size);
    await seen(page);
    await fits(page);
  }
}
/** The places there are, along the top or, on a phone, along the bottom beside a plus sign. */
const places = (page: Page, bar: 'Main' | 'Tabs' = 'Main') =>
  expect(page.getByRole('navigation', { name: bar }).getByRole('link').filter({ hasText: /\S/ }));

test('a helper gets a login, does the repairs, is given more, and leaves', async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const { organizationId, propertyId, email, paid } = await office(db);
  await db.maintenanceRequest.create({
    data: { organizationId, propertyId, unitId: paid.unitId, title: 'No heat', priority: 'URGENT' },
  });
  const hank = {
    name: 'Hank Moss',
    email: `hank-${randomUUID()}@example.test`,
    password: 'HankDemo#2026',
  };
  await signInTo(page, '/dashboard', email, PASSWORD);
  await page.getByRole('button', { name: /^Account menu/ }).click();
  await page.getByRole('link', { name: 'Team', exact: true }).click();
  const row = (name: string) => page.getByRole('row').filter({ hasText: name });
  await expect(row('Morgan Manager (you)')).toContainText('Everything');
  await expect(row('Morgan Manager').getByRole('button')).toHaveCount(0);

  await page.getByRole('link', { name: 'Add person' }).click();
  const added = page.getByRole('dialog', { name: 'Add person' });
  await added.getByLabel('Name').fill(hank.name);
  await added.getByLabel('Email').fill(hank.email);
  await added.getByRole('button', { name: 'Add person' }).click();
  await expect(added.getByText('Choose at least one.')).toBeVisible();
  await check(page);
  await added.getByRole('checkbox', { name: /^Repairs/ }).check();
  await added.getByRole('button', { name: 'Add person' }).click();
  await expect(added).toBeHidden();
  await expect(page.getByText('Sandbox email ready to view').first()).toBeVisible();
  await expect(page.getByRole('list', { name: `Access of ${hank.name}` })).toHaveText('Repairs');
  await expect(row(hank.name)).toContainText('Invited');
  await check(page);
  const invite = await openEmail(
    db,
    row(hank.name).getByRole('link', { name: `View email to ${hank.name}` }),
    'Your login for Monthly',
    'Choose a password',
  );

  // On a phone: what is broken, who lives there, and nothing of the rent.
  const theirs = await device(browser, phone);
  await choosePassword(theirs, invite, hank.name, hank.password);
  await expect(theirs).toHaveURL(/\/dashboard$/);
  await places(theirs, 'Tabs').toHaveText([/^Today/, 'Homes', 'Repairs']);
  await expect(theirs.getByRole('link', { name: /No heat/ })).toBeVisible();
  await expect(theirs.locator('main')).not.toContainText('$');
  await seen(theirs);
  await theirs
    .getByRole('navigation', { name: 'Tabs' })
    .getByRole('link', { name: 'Homes' })
    .click();
  await tile(theirs, /^Maple Court 2B, Dana Das, No repairs$/).click();
  const home = beside(theirs, 'Maple Court 2B');
  await expect(home.getByRole('link', { name: 'Call Dana Das' })).toBeVisible();
  await expect(home.getByRole('button', { name: 'Record payment' })).toHaveCount(0);
  await home.getByRole('button', { name: 'New repair' }).click();
  await home.getByRole('textbox', { name: 'What' }).fill('Leaking tap');
  await seen(theirs);
  await fits(theirs);
  await home.getByRole('button', { name: 'Save repair' }).click();
  await expect(home.getByText('Leaking tap')).toBeVisible();
  const [tap] = await db.maintenanceEvent.findMany({
    where: { organizationId, maintenanceRequest: { title: 'Leaking tap' } },
    include: { actor: true },
  });
  expect(tap.actor).toMatchObject({ name: hank.name, role: 'HELPER' });

  // A page that isn't theirs leads back to Today, and says so.
  await theirs.goto('/money');
  await expect(theirs).toHaveURL(/\/dashboard/);
  await expect(theirs.getByText('You don’t have access to that page.')).toBeVisible();

  // More to do is there with the next page, without signing in again.
  await page.reload();
  await expect(row(hank.name)).toContainText('Active');
  const edited = page.getByRole('dialog', { name: 'Edit person' });
  const edit = () => page.getByRole('button', { name: `Edit ${hank.name}` }).click();
  await edit();
  await edited.getByRole('checkbox', { name: /^Money/ }).check();
  await edited.getByRole('button', { name: 'Save' }).click();
  await expect(edited).toBeHidden();
  await expect(row(hank.name)).toContainText('Money');
  await theirs.goto('/money');
  await expect(theirs).toHaveURL(/\/money$/);
  await places(theirs, 'Tabs').toHaveText([/^Today/, 'Homes', 'Money']);

  // Whoever leaves is out at once, and the link they came in with opens nothing any more.
  await edit();
  await expect(edited.getByLabel('Name')).toHaveValue(hank.name);
  await edited.getByRole('button', { name: 'Remove' }).click();
  await page
    .getByRole('dialog', { name: 'Remove this person?' })
    .getByRole('button', { name: 'Remove' })
    .click();
  await expect(row(hank.name)).toHaveCount(0);
  await theirs.goto('/dashboard');
  await expect(theirs).toHaveURL(/\/sign-in/);
  await theirs.goto(invite);
  await expect(theirs.getByRole('heading', { name: 'This link no longer works' })).toBeVisible();
  await theirs.context().close();
});

test('an owner who joins the team signs in once more, and is there', async ({ page, browser }) => {
  test.setTimeout(60_000);
  const { organizationId, email } = await office(db);
  const { passwordHash } = await db.user.findFirstOrThrow({ where: { email } });
  const olive = { name: 'Olive Tran', email: `olive-${randomUUID()}@example.test` };
  await db.user.create({ data: { organizationId, role: 'OWNER', passwordHash, ...olive } });
  const theirs = await device(browser);
  await signInTo(theirs, '/sign', olive.email, PASSWORD);
  await expect(theirs.getByRole('heading', { name: 'Leases', level: 1 })).toBeVisible();

  await signInTo(page, '/team?add=1', email, PASSWORD);
  const added = page.getByRole('dialog', { name: 'Add person' });
  await added.getByLabel('Name').fill(olive.name);
  await added.getByLabel('Email').fill(olive.email);
  await added.getByText('Everything', { exact: true }).click();
  await added.getByRole('button', { name: 'Add person' }).click();
  await expect(added).toBeHidden();
  await expect(page.getByRole('row').filter({ hasText: olive.name })).toContainText('Active');

  await theirs.goto('/sign');
  await expect(theirs).toHaveURL(/\/sign-in/);
  await signInTo(theirs, '/team', olive.email, PASSWORD);
  await expect(theirs.getByText('Olive Tran (you)')).toBeVisible();
  await theirs.context().close();
});

test('a bookkeeper writes down the rent, and somebody else finds the tenants', async ({ page }) => {
  test.setTimeout(90_000);
  const { organizationId, email, late, vacant } = await office(db);
  const { passwordHash } = await db.user.findFirstOrThrow({ where: { email } });
  const helper = async (name: string, area: 'MONEY' | 'LEASING') => {
    const address = `${name.toLowerCase()}-${randomUUID()}@example.test`;
    await db.user.create({
      data: {
        ...{ organizationId, name, passwordHash, email: address },
        role: 'HELPER',
        areas: [area],
      },
    });
    return address;
  };
  await page.setViewportSize(desktop);

  await signInTo(page, `/properties?home=${late.unitId}`, await helper('Hugh', 'MONEY'), PASSWORD);
  await places(page).toHaveText([/^Today/, 'Homes', 'Money']);
  const rented = beside(page, 'Maple Court 2B');
  await rented.getByRole('button', { name: 'Record payment' }).click();
  await rented.getByText('Cash', { exact: true }).click();
  await rented.getByRole('button', { name: 'Save payment' }).click();
  await expect(page.getByText('Payment recorded')).toBeVisible();
  await expect(rented.getByText(/^\w+ paid$/)).toBeVisible();
  await check(page);
  await page.goto(`/leases/${late.id}`);
  await expect(page.getByText('You don’t have access to that page.')).toBeVisible();
  await page.goto(`/leases/${late.id}/ledger`);
  await expect(page.getByText('No open charges')).toBeVisible();
  await check(page);

  await page.context().clearCookies();
  await signInTo(page, `/properties?home=${vacant}`, await helper('Hope', 'LEASING'), PASSWORD);
  await places(page).toHaveText([/^Today/, 'Homes', 'Leasing']);
  await beside(page, 'Maple Court 1B').getByRole('link', { name: 'Open in Leasing' }).click();
  await expect(page).toHaveURL(new RegExp(`/leasing\\?home=${vacant}`));
  await expect(page.getByRole('heading', { name: 'Leasing', level: 1 })).toBeVisible();
  await check(page);
  await page.goto('/tenants');
  await expect(page.getByRole('row').filter({ hasText: 'Dana Das' })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'Balance' })).toHaveCount(0);
  await check(page);
});
