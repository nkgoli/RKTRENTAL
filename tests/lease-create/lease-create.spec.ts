import { expect, test, type Page } from '@playwright/test';
import { PrismaClient } from '@prisma/client';
import { hashPassword } from '../../src/lib/auth/password';
import {
  addTenant,
  builder,
  clause,
  fits,
  goTo,
  next,
  openBuilder,
  ready,
  seen,
  signInTo,
  step,
  tenantEmail,
  tenantPassword,
} from './builder';

const unitId = 'seed-unit-maple-7';
const place = 'Maple Court · Unit 3A';
/** The seeded owner signs for the landlord but has no password of their own. */
const owner = {
  id: 'seed-harbor-owner',
  email: 'owner@harborholdings.example',
  name: 'Harbor Holdings LLC',
  password: 'HarborDemo#2026',
};
/** A term of its own per run, so a database that is kept never has two leases overlap. */
const year = 2100 + (Math.floor(Date.now() / 1000) % 3000);

async function sign(page: Page, name: string) {
  await page.getByRole('textbox', { name: 'Full name' }).fill(name);
  await page.getByLabel('Phone').fill('512-555-0142');
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Sign lease', exact: true }).click();
  await expect(page.getByText('You signed this lease.')).toBeVisible();
}

test('unit picker fits a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signInTo(page, '/leases/new');
  const picker = page.getByRole('region', { name: 'New lease', exact: true });
  await expect(picker).not.toHaveAttribute('inert', '');
  await fits(page);
  await expect(page.getByRole('radio', { name: place, exact: true })).toBeVisible();
  // An occupied home shows once it is asked for, by name or with the filter.
  const taken = page.getByRole('radio', { name: 'Maple Court · Unit 4B', exact: true });
  await expect(taken).toBeHidden();
  await page.getByRole('searchbox', { name: 'Search units' }).fill('4B');
  await expect(taken).toBeVisible();
  await expect(page.getByRole('radio', { name: place, exact: true })).toBeHidden();
  const start = page.getByRole('button', { name: 'Start lease', exact: true });
  await expect(start).toBeInViewport({ ratio: 1 });
  await seen(page);
});

test('a lease is written, left, resumed, sent, and signed by both sides', async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  await signInTo(page, '/leases/new');
  await expect(page.getByRole('region', { name: 'New lease', exact: true })).not.toHaveAttribute(
    'inert',
    '',
  );
  // A search finds it whether or not an earlier run left it occupied.
  await page.getByRole('searchbox', { name: 'Search units' }).fill('3A');
  await page.getByRole('radio', { name: place, exact: true }).check();
  await page.getByRole('button', { name: /^Start (lease|a separate lease)$/ }).click();
  await ready(page, 'Term');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(place);

  await page.getByLabel('Start date').fill(`${year}-02-15`);
  await expect(page.getByText(`Ends February 14, ${year + 1}`)).toBeVisible();
  await next(page, 'Rent');

  await page.getByLabel('Monthly rent').fill('1600');
  await page.getByLabel('Due on the').selectOption('5');
  await page.getByLabel('Security deposit').fill('1600');
  await page.getByLabel('Move-in fee').fill('150');
  const charges = page.getByTestId('charges-preview');
  await expect(charges).toContainText('Prorated rent · February');
  await expect(charges).toContainText(`March 5, ${year}`);
  await next(page, 'People');

  await addTenant(page, 'Alex Rivera');
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue(owner.name);
  // Every lease needs one, and the seeded owner has none until a lease has given it.
  await page.getByLabel('Address', { exact: true }).fill('80 Harbor St, Austin, TX 78701');
  await next(page, 'Details');

  await page.getByRole('group', { name: 'Pets' }).getByText('Allowed', { exact: true }).click();
  await page.getByLabel('Approved pets').fill('One cat');
  await page.getByLabel('Pet deposit').fill('250');
  await page
    .getByRole('group', { name: 'Electricity' })
    .getByText('Tenant', { exact: true })
    .click();
  await page.getByRole('group', { name: 'Water' }).getByText('Landlord', { exact: true }).click();
  await next(page, 'Agreement');

  // The wording follows the answers.
  await expect(clause(page, 'Pets')).toContainText('One cat');
  await expect(clause(page, 'No pets')).toHaveCount(0);

  // Left here, it opens here again.
  await page.getByRole('button', { name: 'Save and exit' }).click();
  await expect(page).toHaveURL(/\/leases\?tab=drafts/);
  await page.goto(`/leases/new?unit=${unitId}`);
  await page.getByRole('radio', { name: place, exact: true }).check();
  await page.getByRole('link', { name: 'Resume draft' }).click();
  await ready(page, 'Agreement');

  await page.getByRole('button', { name: 'Add clause' }).click();
  await page
    .getByRole('combobox', { name: 'Search or name a new one' })
    .fill('Move-in walkthrough');
  await page.getByRole('option', { name: 'New “Move-in walkthrough”' }).click();
  const added = clause(page, 'Move-in walkthrough');
  await added
    .getByRole('textbox', { name: 'Move-in walkthrough wording' })
    .fill('Tenant and Landlord will walk through the home together on the start date.');
  await expect(page.getByRole('status').filter({ hasText: 'Draft saved' })).toBeVisible();
  await seen(page);
  await next(page, 'Review');

  const file = `House rules ${year}.pdf`;
  await page.getByLabel('Choose files').setInputFiles({
    name: file,
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\n%%EOF'),
  });
  const use = page.getByLabel(`Use of ${file}`);
  await expect(use).toHaveValue('ADDENDUM');
  const signers = page.getByRole('list', { name: 'Signers' });
  await expect(signers).toContainText('Alex Rivera');
  await expect(signers).toContainText(owner.name);
  await expect(signers.getByText('Ready')).toHaveCount(2);
  await seen(page);

  await page.getByRole('button', { name: 'Send for signature' }).click();
  await expect(step(page)).toHaveText('Lease sent', { timeout: 20_000 });
  const href = await page.getByRole('link', { name: 'View lease' }).getAttribute('href');
  const leaseId = href!.split('/').at(-1)!;
  const stored = await page.request.get(`/api/files?targetType=lease&targetId=${leaseId}`);
  const { files } = (await stored.json()) as { files: { name: string; kind: string }[] };
  expect(files.find(({ name }) => name === file)?.kind).toBe('ADDENDUM');

  // Each side reads the same lease and signs it.
  const path = `/sign/leases/${leaseId}`;
  const tenant = await (await browser.newContext()).newPage();
  await signInTo(tenant, path, tenantEmail, tenantPassword);
  await expect(tenant).toHaveURL(new RegExp(`${path}$`));
  await expect(tenant.getByRole('article')).toContainText('walk through the home together');
  await expect(tenant.getByRole('article')).toContainText('$1,600.00');
  await expect(
    tenant.getByRole('article').getByRole('link', { name: `Download ${file}` }),
  ).toBeVisible();
  await seen(tenant);
  await sign(tenant, 'Alex Rivera');
  await tenant.context().close();

  const client = new PrismaClient();
  const { passwordHash } = await client.user.findUniqueOrThrow({ where: { id: owner.id } });
  try {
    await client.user.update({
      where: { id: owner.id },
      data: { passwordHash: await hashPassword(owner.password) },
    });
    const landlord = await (await browser.newContext()).newPage();
    await signInTo(landlord, path, owner.email, owner.password);
    await sign(landlord, owner.name);
    await expect(
      landlord.getByRole('link', { name: 'Download Signed lease agreement.pdf' }),
    ).toBeVisible({ timeout: 20_000 });
    await landlord.context().close();
  } finally {
    await client.user.update({ where: { id: owner.id }, data: { passwordHash } });
    await client.$disconnect();
  }

  await page.goto(`/leases/${leaseId}?tab=agreement`);
  const agreement = page.getByRole('region', { name: 'Lease agreement' });
  await expect(agreement).toContainText('walk through the home together');
  await expect(agreement).toContainText('One cat');
  const signatures = page.getByRole('region', { name: 'Signatures' });
  await expect(signatures).toContainText('Signed');
  await expect(
    signatures.getByRole('link', { name: /^Download Signed lease agreement/ }),
  ).toBeVisible();
  // A signed lease is not taken back, and its files stay.
  await expect(page.getByRole('button', { name: 'Edit lease' })).toHaveCount(0);
  await page.goto(`/leases/${leaseId}?tab=documents`);
  for (const name of [/^More for Signed lease agreement/, `More for ${file}`]) {
    await page.getByRole('button', { name }).click();
    await expect(page.getByRole('button', { name: 'Delete Part of the lease' })).toBeDisabled();
    await page.keyboard.press('Escape');
  }

  await page.goto(`/properties/seed-property-maple/payments?unit=${unitId}`);
  for (const charge of [
    'Prorated February rent, Feb 15',
    'Security deposit, Feb 15',
    'Move-in fee, Feb 15',
    'Pet deposit, Feb 15',
    'March rent, Mar 5',
  ])
    await expect(page.getByRole('checkbox', { name: `Select ${charge}, ${year}` })).toHaveCount(1);
});

test('the pet wording follows the answer in Details', async ({ page }) => {
  await signInTo(page, '/leases');
  await openBuilder(page, `unit=${unitId}&fresh=1`);
  await goTo(page, 'Agreement');
  await expect(clause(page, 'No pets')).toHaveCount(1);
  await expect(clause(page, 'Pets')).toHaveCount(0);

  await goTo(page, 'Details');
  await page.getByRole('group', { name: 'Pets' }).getByText('Allowed', { exact: true }).click();
  await goTo(page, 'Agreement');
  await expect(clause(page, 'Pets')).toHaveCount(1);
  await expect(clause(page, 'No pets')).toHaveCount(0);
  // What is missing is asked for where the lease is read.
  await expect(page.getByRole('button', { name: /to fill in$/ })).toBeVisible();

  // Its menu leads back to the answer that put it there.
  await clause(page, 'Pets').locator('input').first().focus();
  await page.getByRole('button', { name: 'More for Pets' }).click();
  await page.getByRole('button', { name: 'Change in Details' }).click();
  await expect(step(page)).toHaveText('Details');
  await page.getByRole('group', { name: 'Pets' }).getByText('Not allowed', { exact: true }).click();
  await goTo(page, 'Agreement');
  await expect(clause(page, 'No pets')).toHaveCount(1);
  await expect(clause(page, 'Pets')).toHaveCount(0);
});

test('two clauses that cannot both be true are found and settled', async ({ page }) => {
  await signInTo(page, '/leases');
  await openBuilder(page, `unit=${unitId}&fresh=1`);
  await goTo(page, 'Agreement');
  await expect(page.getByRole('button', { name: /conflicts?$/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Add clause' }).click();
  await page.getByRole('combobox', { name: 'Search or name a new one' }).fill('Cats');
  await page.getByRole('option', { name: 'New “Cats”' }).click();
  await clause(page, 'Cats')
    .getByRole('textbox', { name: 'Cats wording' })
    .fill('Tenant may keep two cats in the home.');
  const found = page.getByRole('button', { name: '1 conflict' });
  await expect(found).toBeVisible();
  await found.click();
  await expect(page.getByRole('dialog', { name: 'Conflicts' })).toContainText('No pets');
  await page.keyboard.press('Escape');

  // The lease cannot be sent until it is settled.
  await goTo(page, 'Review');
  const open = page.getByRole('region', { name: 'To finish' });
  await expect(open).toBeVisible();
  await page.getByRole('button', { name: 'Send for signature' }).click();
  await expect(open).toBeFocused();
  await goTo(page, 'Agreement');
  await clause(page, 'Cats').locator('input').first().focus();
  await page.getByRole('button', { name: 'More for Cats' }).click();
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(page.getByRole('button', { name: /conflicts?$/ })).toHaveCount(0);
});

test('a step with a missing value stays open', async ({ page }) => {
  await signInTo(page, '/leases');
  await openBuilder(page, 'unit=seed-unit-cedar-8&fresh=1');
  const start = page.getByLabel('Start date');
  await start.fill('');
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByText('Enter a valid start date.')).toBeVisible();
  await expect(step(page)).toHaveText('Term');
  await expect(start).toBeFocused();
});

test('leaving while a save fails asks first, keeps what was typed, and works on a second try', async ({
  page,
}) => {
  await signInTo(page, '/leases');
  await openBuilder(page, `unit=${unitId}&fresh=1`);
  await page.getByLabel('Start date').fill(`${year + 2}-06-01`);
  await next(page, 'Rent');
  await expect(page.getByRole('status').filter({ hasText: 'Draft saved' })).toBeVisible();
  const draft = page.url();
  expect(draft).toMatch(/\?draft=/);

  await page.route('**/leases/new?*', (route) =>
    route.request().method() === 'POST' ? route.abort('failed') : route.continue(),
  );
  await page.getByLabel('Monthly rent').fill('1893');
  const exit = page.getByRole('button', { name: 'Save and exit' });
  await exit.click();
  const asked = page.getByRole('dialog', { name: 'Leave without saving?' });
  await asked.getByRole('button', { name: 'Cancel' }).click();
  await expect(asked).toBeHidden();
  await expect(
    page.getByRole('alert').filter({ hasText: 'Your changes could not be saved.' }),
  ).toBeVisible();
  await expect(page.getByLabel('Monthly rent')).toHaveValue('1893');

  await page.unroute('**/leases/new?*');
  await exit.click();
  await expect(page).toHaveURL(/\/leases\?tab=drafts/);
  await page.goto(draft);
  await ready(page, 'Rent');
  await expect(page.getByLabel('Monthly rent')).toHaveValue('1893');
});

test('a renewal opens with the following term', async ({ page }) => {
  await signInTo(page, '/leases');
  await openBuilder(page, 'renew=seed-lease-maple-11&fresh=1');
  await expect(builder(page)).toContainText('Current lease ends November 30, 2026');
  await expect(page.getByLabel('Start date')).toHaveValue('2026-12-01');
  await expect(page.getByText('Ends November 30, 2027')).toBeVisible();
});

test('every step fits a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signInTo(page, '/leases');
  await openBuilder(page, `unit=${unitId}&fresh=1`);
  for (const title of ['Term', 'Rent', 'People', 'Details', 'Agreement', 'Review']) {
    if (title !== 'Term') await goTo(page, title);
    await fits(page);
    await expect(builder(page).locator('footer .btn-primary')).toBeInViewport({ ratio: 1 });
    await seen(page);
  }
});
