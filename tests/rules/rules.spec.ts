import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { hashPassword } from '../../src/lib/auth/password';
import { connect } from '../../src/lib/db/connect';
import { leasePlace, rulePath } from '../../src/lib/rules/core';
import { device, openEmail, phone } from '../auth/by-email';
import { createDraft, createHome } from '../db/home';
import { office, PASSWORD } from '../homes/office';
import { fits, openLease, seen, sign, signInTo } from '../lease-create/editor';

const db = connect();
test.afterAll(() => db.$disconnect());

const DAY = 86_400_000;
const day = (away: number) => new Date(Date.now() + away * DAY).toISOString().slice(0, 10);
const pdf = (name: string) => ({
  name,
  mimeType: 'application/pdf',
  buffer: Buffer.from('%PDF-1.4\n%%EOF'),
});

/** As a person sees it, and as an accessibility check does. */
async function check(page: Page) {
  await seen(page);
  await fits(page);
}
const rule = (page: Page, title: string) =>
  page
    .getByRole('listitem')
    .filter({ has: page.getByRole('heading', { name: title, exact: true }) });

for (const [size, width] of [
  ['desktop', 1440],
  ['tablet', 820],
  ['phone', 390],
] as const)
  test(`a landlord adds, changes and removes a house rule on a ${size}`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width, height: 900 });
    const { organizationId, email, late } = await office(db);
    const mails = (subject: string) =>
      db.emailDelivery.count({ where: { organizationId, kind: 'RULE', subject } });
    await signInTo(page, '/leasing', email, PASSWORD);
    await page.getByLabel('More', { exact: true }).click();
    await page.getByRole('link', { name: 'House rules' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('House rules');
    await check(page);

    // One of those that are ready, for everybody.
    await page.getByRole('button', { name: 'Quiet hours' }).click();
    const adding = page.getByRole('dialog', { name: 'Add rule' });
    await expect(adding.getByLabel('Title')).toHaveValue('Quiet hours');
    await expect(adding.getByLabel('Title')).toBeFocused();
    await expect(adding.getByLabel('Applies to')).toHaveValue('all');
    await check(page);
    await adding.getByRole('button', { name: 'Add rule' }).click();
    const quiet = rule(page, 'Quiet hours');
    await expect(page.getByRole('region', { name: 'All homes' })).toContainText('Quiet hours');
    await expect(quiet.getByRole('link', { name: 'View email' })).toBeVisible();
    expect(await mails('New house rule: Quiet hours')).toBe(3);
    await check(page);

    // Another in their own words, with a file and for one home.
    await page.getByRole('button', { name: 'Add rule' }).click();
    await adding.getByRole('button', { name: 'Add rule' }).click();
    await expect(adding.getByLabel('Title')).toBeFocused();
    await expect(adding).toContainText('Enter a title.');
    await adding.getByLabel('Title').fill('Dog');
    await expect(adding.getByRole('button', { name: 'Parking' })).toBeDisabled();
    await adding.getByLabel('Add a file').setInputFiles(pdf('Dog rules.pdf'));
    await adding.getByLabel('Applies to').selectOption(leasePlace(late.id));
    await adding.getByLabel('From').fill(day(3));
    await expect(adding).toContainText('Some states ask for 30 days’ notice.');
    await adding.getByLabel('Email tenants').uncheck();
    await check(page);
    await adding.getByRole('button', { name: 'Add rule' }).click();
    const dog = rule(page, 'Dog');
    await expect(dog).toContainText('Not emailed');
    await expect(dog.getByRole('link', { name: 'Dog rules.pdf' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Maple Court 2B' })).toContainText('Dana Das');
    await check(page);

    // Emailed later on, and printed for whoever has no email.
    await dog.getByLabel('More about Dog').click();
    await check(page);
    const print = dog.getByRole('link', { name: 'Print' });
    const printed = await page.request.get((await print.getAttribute('href'))!);
    expect([printed.status(), printed.headers()['content-type']]).toEqual([200, 'application/pdf']);
    await dog.getByRole('button', { name: 'Email tenants' }).click();
    await expect(dog.getByRole('link', { name: 'View email' })).toBeVisible();
    expect(await mails('New house rule: Dog')).toBe(1);

    // Put right.
    await quiet.getByLabel('More about Quiet hours').click();
    await quiet.getByRole('button', { name: 'Edit' }).click();
    const editing = page.getByRole('dialog', { name: 'Edit rule' });
    await editing.getByLabel('Rule', { exact: true }).fill('No loud music after 11 PM.');
    await check(page);
    await editing.getByRole('button', { name: 'Save' }).click();
    await expect(editing).toBeHidden();
    await expect(quiet).toContainText('No loud music after 11 PM.');
    await expect.poll(() => mails('House rule changed: Quiet hours')).toBe(3);

    // Removed, which can be undone at once or later.
    const remove = async () => {
      await quiet.getByLabel('More about Quiet hours').click();
      await quiet.getByRole('button', { name: 'Remove' }).click();
      const asked = page.getByRole('dialog', { name: 'Remove “Quiet hours”?' });
      await expect(asked.getByLabel('Email tenants')).toBeChecked();
      await asked.getByLabel('Email tenants').uncheck();
      await check(page);
      await asked.getByRole('button', { name: 'Remove' }).click();
      await expect(quiet).toHaveCount(0);
    };
    await remove();
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(quiet).toBeVisible();
    await remove();
    const removed = page.getByRole('region', { name: 'Removed' });
    await removed.locator('summary').click();
    await check(page);
    await removed.getByRole('button', { name: 'Put back Quiet hours' }).click();
    await expect(quiet).toBeVisible();
    await expect(removed).toHaveCount(0);
    expect(await mails('House rule removed: Quiet hours')).toBe(0);
  });

test('a rule of one lease is added on its page', async ({ page }) => {
  const { organizationId, email, late, paid } = await office(db);
  await db.houseRule.create({
    data: {
      ...{ organizationId, title: 'Trash', text: 'Use the marked bins.', sendKey: randomUUID() },
      startsOn: new Date(day(-40)),
    },
  });
  await signInTo(page, `/leases/${late.id}?tab=agreement`, email, PASSWORD);
  const card = page.getByRole('region', { name: 'House rules' });
  await expect(rule(page, 'Trash')).toContainText('Not emailed');
  await card.getByRole('button', { name: 'Add rule' }).click();
  const adding = page.getByRole('dialog', { name: 'Add rule' });
  await expect(adding.getByLabel('Applies to')).toHaveValue(leasePlace(late.id));
  await adding.getByLabel('Title').fill('Bikes');
  await adding.getByLabel('Rule', { exact: true }).fill('Keep them in the yard.');
  await adding.getByRole('button', { name: 'Add rule' }).click();
  await expect(rule(page, 'Bikes')).toContainText('This lease');
  await expect(rule(page, 'Trash')).toContainText('All homes');
  await expect(rule(page, 'Bikes').getByRole('link', { name: 'View email' })).toBeVisible();
  await check(page);

  // The neighbors have nothing to do with it.
  await page.goto(`/leases/${paid.id}?tab=agreement`);
  await expect(rule(page, 'Trash')).toBeVisible();
  await expect(rule(page, 'Bikes')).toHaveCount(0);
});

test('a tenant is told of a house rule and reads it', async ({ page, browser }) => {
  test.setTimeout(90_000);
  const { organizationId, email, paid } = await office(db);
  const { tenantId } = await db.leaseTenant.findFirstOrThrow({ where: { leaseId: paid.id } });
  const alex = `alex-${randomUUID()}@example.test`;
  const { id: userId } = await db.user.create({
    data: {
      ...{ organizationId, name: 'Alex Rivera', email: alex, role: 'TENANT' },
      passwordHash: await hashPassword(PASSWORD),
    },
  });
  await db.tenant.update({ where: { id: tenantId }, data: { email: alex, userId } });
  await signInTo(page, '/leases/rules', email, PASSWORD);
  await page.getByRole('button', { name: 'Trash' }).click();
  const adding = page.getByRole('dialog', { name: 'Add rule' });
  await adding.getByLabel('Add a file').setInputFiles(pdf('Pickup days.pdf'));
  await adding.getByLabel('Applies to').selectOption(leasePlace(paid.id));
  await adding.getByRole('button', { name: 'Add rule' }).click();
  const link = await openEmail(
    db,
    rule(page, 'Trash and recycling').getByRole('link', { name: 'View email' }),
    'New house rule: Trash and recycling',
    'Read rule',
  );

  // It opens where the email leads.
  const theirs = await device(browser, phone);
  await signInTo(theirs, '/home', alex, PASSWORD);
  const { pathname, search, hash } = new URL(link);
  await theirs.goto(pathname + search + hash);
  const read = theirs.locator('details').filter({ hasText: 'Trash and recycling' });
  await expect(read).toHaveAttribute('open', '');
  await expect(read).toContainText('Bag trash');
  await check(theirs);
  const file = await theirs.request.get(
    (await read.getByRole('link', { name: 'Pickup days.pdf' }).getAttribute('href'))!,
  );
  expect([file.status(), file.headers()['content-type']]).toEqual([200, 'application/pdf']);

  // Home says so too, until it isn't news any more.
  await theirs.goto('/home');
  const news = theirs.getByRole('region', { name: 'New house rule' });
  await check(theirs);
  await news.getByRole('link', { name: 'Trash and recycling' }).click();
  await expect(theirs).toHaveURL(new RegExp(`/lease#rule-`));
  await expect(read).toHaveAttribute('open', '');
  await db.houseRule.updateMany({
    where: { organizationId },
    data: { changedAt: new Date(Date.now() - 60 * DAY), startsOn: new Date(day(-30)) },
  });
  await theirs.goto('/home');
  await expect(theirs.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(news).toHaveCount(0);
  await theirs.context().close();
});

test('house rules stand beside a lease that is signed, and nobody signs them', async ({
  page,
  browser,
}) => {
  test.setTimeout(90_000);
  const home = await createHome(db);
  const { organizationId, account } = home;
  const email = `morgan-${randomUUID()}@example.test`;
  const passwordHash = await hashPassword(PASSWORD);
  await db.user.create({
    data: { organizationId, role: 'MANAGER', name: 'Morgan Manager', email, passwordHash },
  });
  await db.user.update({ where: { id: account.id }, data: { passwordHash } });
  const { id } = await db.houseRule.create({
    data: {
      ...{ organizationId, title: 'Grills', text: 'No charcoal grills.', sendKey: randomUUID() },
      startsOn: new Date(day(-40)),
    },
  });
  const { leaseId } = await createDraft(db, home);
  await signInTo(page, `/leases/${leaseId}?tab=agreement`, email, PASSWORD);
  const card = page.getByRole('region', { name: 'House rules' });
  await card.locator('summary').click();
  await expect(card).toContainText('No charcoal grills.');
  await expect(card.getByRole('button')).toHaveCount(0);
  await check(page);
  await openLease(page, `draft=${leaseId}`);
  await page.getByRole('button', { name: 'Send to sign' }).click();
  await page
    .getByRole('dialog', { name: 'Send to sign' })
    .getByRole('button', { name: 'Send', exact: true })
    .click();
  await expect(page.getByRole('group', { name: 'Lease sent' })).toBeVisible({ timeout: 20_000 });

  const theirs = await device(browser, phone);
  await signInTo(theirs, `/sign/leases/${leaseId}`, account.email, PASSWORD);
  const rules = theirs.getByRole('region', { name: 'House rules' });
  await rules.locator('summary').click();
  await expect(rules).toContainText('No charcoal grills.');
  await check(theirs);
  await sign(theirs, account.name);
  // What they signed says nothing of it.
  const { snapshot } = await db.leaseAgreement.findFirstOrThrow({ where: { leaseId } });
  expect(JSON.stringify(snapshot)).not.toContain('charcoal');
  await theirs.goto(`/lease?lease=${leaseId}${rulePath(id).replace('/lease', '')}`);
  await expect(theirs.locator('details').filter({ hasText: 'Grills' })).toHaveAttribute('open', '');
  await check(theirs);
  await theirs.context().close();
});
