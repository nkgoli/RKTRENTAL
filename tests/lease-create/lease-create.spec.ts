import { expect, test, type Page } from '@playwright/test';
import { PrismaClient } from '@prisma/client';
import { hashPassword } from '../../src/lib/auth/password';
import { inputDate, longDate, sampleLease } from '../support/sample-lease';
import {
  addTenant,
  clause,
  editor,
  fits,
  openLease,
  ready,
  saved,
  seen,
  sign,
  signInTo,
  terms,
  unfold,
} from './editor';

const unitId = 'seed-unit-maple-7';
const place = 'Maple Court 3A';
/** The seeded owner signs for the landlord but has no password of their own. */
const owner = {
  id: 'seed-harbor-owner',
  email: 'owner@harborholdings.example',
  name: 'Harbor Holdings LLC',
  password: 'HarborDemo#2026',
};
/** A term of its own per run, so a database that is kept never has two leases overlap. */
const year = 2100 + (Math.floor(Date.now() / 1000) % 3000);
/** Somebody of its own as well: a lease that everybody has signed stays, and so do they. */
const dana = {
  name: `Dana Whitlock ${year}`,
  email: `dana-${year}@example.test`,
  password: 'DanaDemo#2026',
};

const picker = (page: Page) => page.getByRole('region', { name: 'New lease', exact: true });
const search = (page: Page) => page.getByRole('searchbox', { name: 'Search homes' });
const toSend = (page: Page) => page.getByRole('button', { name: 'Send to sign' });
const sending = (page: Page) => page.getByRole('dialog', { name: 'Send to sign' });

test('the home picker fits a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signInTo(page, '/leases/new');
  await expect(picker(page)).not.toHaveAttribute('inert', '');
  await fits(page);
  const homes = page.getByRole('list', { name: 'Homes' });
  const free = homes.getByRole('link', { name: new RegExp(`^${place}`) });
  await expect(free).toBeVisible();
  // An occupied home shows once it is asked for, by name or with the filter.
  const taken = homes.getByRole('link', { name: 'Maple Court 4B', exact: true });
  await expect(taken).toHaveCount(0);
  await page.getByRole('button', { name: /^All/ }).click();
  await expect(taken).toBeVisible();
  await page.getByRole('button', { name: /^Available/ }).click();
  await search(page).fill('4B');
  await expect(taken).toBeVisible();
  await expect(free).toHaveCount(0);
  await seen(page);
});

test('a lease is written, left, resumed, sent, and signed by both sides', async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const client = new PrismaClient();
  const { organizationId } = await client.unit.findUniqueOrThrow({ where: { id: unitId } });
  const { id: userId } = await client.user.create({
    data: {
      ...{ organizationId, name: dana.name, email: dana.email, role: 'TENANT' },
      passwordHash: await hashPassword(dana.password),
    },
  });
  await client.tenant.create({
    data: { organizationId, userId, name: dana.name, email: dana.email },
  });
  await signInTo(page, '/leases/new');
  await expect(picker(page)).not.toHaveAttribute('inert', '');
  // A search finds it whether or not an earlier run left it occupied, or left a draft.
  await search(page).fill('3A');
  await page
    .getByRole('link', { name: place, exact: true })
    .or(page.getByRole('link', { name: `Start a separate lease for ${place}` }))
    .click();
  await ready(page);
  const title = page.getByRole('heading', { level: 1 });
  await expect(title).toHaveText(place);
  const paper = page.getByRole('article');

  await page.getByLabel('Starts').fill(`${year}-02-15`);
  await expect(page.getByLabel('Ends')).toHaveValue(`${year + 1}-02-14`);
  await expect(paper).toContainText(`February 15, ${year} to February 14, ${year + 1}`);

  await page.getByLabel('Each month').fill('1600');
  await page.getByLabel('Due on the').selectOption('5');
  await page.getByLabel('Deposit', { exact: true }).fill('1600');
  await unfold(page, 'More fees');
  await terms(page).getByRole('textbox', { name: 'Move-in', exact: true }).fill('150');
  await expect(paper).toContainText('Prorated rent · February');

  await addTenant(page, dana.name);
  await expect(title).toHaveText(`${place} ${dana.name}`);
  await unfold(page, 'Landlord');
  await expect(terms(page).getByRole('textbox', { name: 'Name' })).toHaveValue(owner.name);
  // Every lease needs one, and the seeded owner has none until a lease has given it.
  await terms(page)
    .getByRole('textbox', { name: 'Address' })
    .fill('80 Harbor St, Austin, TX 78701');

  await page.getByRole('switch', { name: 'Pets' }).click();
  await page.getByLabel('Approved pets').fill('One cat');
  await page.getByLabel('Pet deposit').fill('250');
  // On in a database that is kept: they are taken over from the lease before.
  const utilities = page.getByRole('button', { name: 'Utilities', exact: true });
  if ((await utilities.getAttribute('aria-pressed')) !== 'true') await utilities.click();
  await unfold(page, 'Utilities');
  await expect(
    page.getByRole('radiogroup', { name: 'Electricity' }).getByRole('radio', { name: 'Tenant' }),
  ).toBeChecked();
  await page.getByRole('radiogroup', { name: 'Gas' }).getByText('None', { exact: true }).click();

  // The wording follows what is set beside it.
  await expect(clause(page, 'Pets')).toContainText('One cat');
  await expect(clause(page, 'No pets')).toHaveCount(0);
  await expect(paper).toContainText('electricity and internet');

  // Left here, it opens here again.
  await saved(page);
  await page.getByRole('link', { name: 'Close' }).click();
  await expect(page).toHaveURL(new RegExp(`/leasing\\?home=${unitId}$`));
  await page.goto(`/leases/new?unit=${unitId}`);
  await expect(page.getByRole('heading', { name: `${place} has a draft` })).toBeVisible();
  await seen(page);
  await page.getByRole('link', { name: 'Resume draft' }).click();
  await ready(page);
  await expect(title).toHaveText(`${place} ${dana.name}`);

  await page.getByRole('button', { name: 'Your own' }).click();
  await page.keyboard.type('Move-in walkthrough');
  await clause(page, 'Move-in walkthrough')
    .getByRole('textbox', { name: 'Move-in walkthrough wording' })
    .fill('Tenant and Landlord will walk through the home together on the start date.');
  await saved(page);
  await seen(page);

  const file = `House rules ${year}.pdf`;
  await unfold(page, 'Files');
  await page.getByLabel('Choose files').setInputFiles({
    name: file,
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\n%%EOF'),
  });
  const use = page.getByLabel(`Use of ${file}`);
  await expect(use).toHaveValue('ADDENDUM');
  await toSend(page).click();
  const signers = sending(page).getByRole('list', { name: 'Signers' });
  await expect(signers).toContainText(dana.name);
  await expect(signers).toContainText(owner.name);
  await expect(signers.getByText('Ready')).toHaveCount(2);
  const charges = sending(page).getByTestId('charges-preview');
  await expect(charges).toContainText('Move-in fee');
  await expect(charges.getByRole('row', { name: /^Next rent/ })).toContainText(`March 5, ${year}`);
  await expect(sending(page).getByText(file)).toBeVisible();
  await seen(page);

  await sending(page).getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByRole('group', { name: 'Lease sent' })).toBeVisible({ timeout: 20_000 });
  await seen(page);
  const href = await page.getByRole('link', { name: 'View lease' }).getAttribute('href');
  const leaseId = href!.split('/').at(-1)!;
  const stored = await page.request.get(`/api/files?targetType=lease&targetId=${leaseId}`);
  const { files } = (await stored.json()) as { files: { name: string; kind: string }[] };
  expect(files.find(({ name }) => name === file)?.kind).toBe('ADDENDUM');

  // Each side reads the same lease and signs it.
  const path = `/sign/leases/${leaseId}`;
  const tenant = await (await browser.newContext()).newPage();
  await signInTo(tenant, path, dana.email, dana.password);
  await expect(tenant).toHaveURL(new RegExp(`${path}$`));
  await expect(tenant.getByRole('article')).toContainText('walk through the home together');
  await expect(tenant.getByRole('article')).toContainText('$1,600.00');
  await expect(
    tenant.getByRole('article').getByRole('link', { name: `Download ${file}` }),
  ).toBeVisible();
  await seen(tenant);
  await sign(tenant, dana.name);
  await tenant.context().close();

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

test('the pet wording follows its switch', async ({ page }) => {
  await signInTo(page, '/leases');
  await openLease(page, `unit=${unitId}&fresh=1`);
  await expect(clause(page, 'No pets')).toHaveCount(1);
  await expect(clause(page, 'Pets')).toHaveCount(0);

  const pets = page.getByRole('switch', { name: 'Pets' });
  await pets.click();
  await expect(clause(page, 'Pets')).toHaveCount(1);
  await expect(clause(page, 'No pets')).toHaveCount(0);

  // Its menu leads back to the switch that put it there.
  await clause(page, 'Pets').locator('input').first().focus();
  await page.getByRole('button', { name: 'More for Pets' }).click();
  await page.getByRole('button', { name: 'Change setting' }).click();
  await expect(pets).toBeFocused();
  await page.keyboard.press('Space');
  await expect(clause(page, 'No pets')).toHaveCount(1);
  await expect(clause(page, 'Pets')).toHaveCount(0);
});

test('two clauses that cannot both be true are found and settled', async ({ page }) => {
  await signInTo(page, '/leases');
  await openLease(page, `unit=${unitId}&fresh=1`);
  const conflicts = page.getByRole('region', { name: 'Conflicts' });
  await expect(conflicts).toHaveCount(0);
  await page.getByRole('button', { name: 'Add clause' }).click();
  await page.getByRole('combobox', { name: 'Search or name a new one' }).fill('Cats');
  await page.getByRole('option', { name: 'New “Cats”' }).click();
  await clause(page, 'Cats')
    .getByRole('textbox', { name: 'Cats wording' })
    .fill('Tenant may keep two cats in the home.');
  await expect(conflicts).toContainText('No pets');

  // The lease cannot be sent until it is settled.
  await toSend(page).click();
  await expect(sending(page)).toBeHidden();
  await expect(page.getByRole('region', { name: 'To finish' })).toContainText(
    'Conflicting terms: Pets',
  );
  await clause(page, 'Cats').locator('input').first().focus();
  await page.getByRole('button', { name: 'More for Cats' }).click();
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(conflicts).toHaveCount(0);
});

test('what is missing is listed, and each leads to its field', async ({ page }) => {
  await signInTo(page, '/leases');
  await openLease(page, 'unit=seed-unit-cedar-8&fresh=1');
  const start = page.getByLabel('Starts');
  await start.fill('');
  await toSend(page).click();
  await expect(sending(page)).toBeHidden();
  const search = page.getByRole('searchbox', { name: 'Search tenants by name or email' });
  await expect(search).toBeFocused();
  await page
    .getByRole('region', { name: 'To finish' })
    .getByRole('button', { name: 'Enter a valid start date.' })
    .click();
  await expect(start).toBeFocused();
  await expect(start).toHaveAttribute('aria-invalid', 'true');
  await seen(page);
});

test('leaving while a save fails asks first, keeps what was typed, and works on a second try', async ({
  page,
}) => {
  await signInTo(page, '/leases');
  await openLease(page, `unit=${unitId}&fresh=1`);
  await page.getByLabel('Starts').fill(`${year + 2}-06-01`);
  await saved(page);
  const draft = page.url();
  expect(draft).toMatch(/\?draft=/);

  await page.route('**/leases/new?*', (route) =>
    route.request().method() === 'POST' ? route.abort('failed') : route.continue(),
  );
  const rent = page.getByLabel('Each month');
  await rent.fill('1893');
  const exit = page.getByRole('link', { name: 'Close', exact: true });
  await exit.click();
  const asked = page.getByRole('dialog', { name: 'Leave without saving?' });
  await asked.getByRole('button', { name: 'Cancel' }).click();
  await expect(asked).toBeHidden();
  await expect(
    page.getByRole('alert').filter({ hasText: 'Your changes could not be saved.' }),
  ).toBeVisible();
  await expect(rent).toHaveValue('$1,893');

  await page.unroute('**/leases/new?*');
  await exit.click();
  await expect(page).toHaveURL(new RegExp(`/leasing\\?home=${unitId}$`));
  await page.goto(draft);
  await ready(page);
  await expect(rent).toHaveValue('$1,893');
});

test('a draft is deleted from its page', async ({ page }) => {
  await signInTo(page, '/leases');
  await openLease(page, `unit=${unitId}&fresh=1`);
  await page.getByLabel('Starts').fill(`${year + 4}-06-01`);
  await saved(page);
  const id = new URL(page.url()).searchParams.get('draft')!;
  await editor(page).locator('header summary').click();
  await page.getByRole('button', { name: 'Delete draft' }).click();
  const asked = page.getByRole('dialog', { name: /^Delete draft lease for/ });
  await expect(asked).toBeVisible();
  await seen(page);
  await asked.getByRole('button', { name: 'Delete draft' }).click();
  await expect(page).toHaveURL(new RegExp(`/leasing\\?home=${unitId}$`));
  await expect(page.getByText('Draft lease deleted.')).toBeVisible();
  const client = new PrismaClient();
  expect(await client.lease.findUnique({ where: { id } })).toBeNull();
  await client.$disconnect();
});

test('a renewal opens with the following term', async ({ page }) => {
  await signInTo(page, '/leases');
  const { endDate, nextStart } = await sampleLease();
  await openLease(page, 'renew=seed-lease-maple-11&fresh=1');
  await expect(editor(page)).toContainText(`The current lease ends ${longDate(endDate)}`);
  await expect(page.getByLabel('Starts')).toHaveValue(inputDate(nextStart));
  // A year, up to the day before the next one.
  const nextEnd = new Date(
    Date.UTC(nextStart.getUTCFullYear() + 1, nextStart.getUTCMonth(), nextStart.getUTCDate() - 1),
  );
  await expect(page.getByLabel('Ends')).toHaveValue(inputDate(nextEnd));
});

test('both sides fit a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signInTo(page, '/leases');
  await openLease(page, `unit=${unitId}&fresh=1`);
  const paper = page.getByRole('article');
  await expect(paper).toBeHidden();
  for (const side of ['Terms', 'Lease']) {
    await page.getByRole('button', { name: side, exact: true }).click();
    await fits(page);
    await expect(toSend(page)).toBeInViewport({ ratio: 1 });
    await seen(page);
  }
  // A value on the paper leads to where it is set, on the other side.
  await paper.getByRole('button', { name: 'Tenant', exact: true }).click();
  await expect(paper).toBeHidden();
  await expect(
    page.getByRole('searchbox', { name: 'Search tenants by name or email' }),
  ).toBeFocused();
});
