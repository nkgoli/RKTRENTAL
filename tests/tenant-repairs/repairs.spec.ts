import { PrismaClient } from '@prisma/client';
import { expect, test, type Page } from '@playwright/test';

/** Tenant repairs at phone width (390px) against the seeded demo database (Alex Rivera). */
const prisma = new PrismaClient();
test.use({ viewport: { width: 390, height: 844 } });
test.afterAll(async () => prisma.$disconnect());

const tenantEmail = 'alex.rivera@email.com';
const tenantPassword = process.env.ROCKETRENTAL_DEMO_TENANT_PASSWORD ?? 'AlexDemo#2026';
const managerEmail = 'jordan.mills@rocketrental.example';
const managerPassword = process.env.ROCKETRENTAL_DEMO_MANAGER_PASSWORD ?? 'JordanDemo#2026';
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);
const otherTitle = 'E2E other unit repair';

async function signIn(page: Page, email: string, password: string, landing: RegExp) {
  await page.goto('/sign-in');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(landing);
}

/** A repair on a different unit and tenant, which Alex must never see. */
async function seedOtherUnitRepair() {
  const alexLease = await prisma.lease.findUniqueOrThrow({ where: { id: 'seed-lease-maple-11' } });
  const unit = await prisma.unit.findFirstOrThrow({
    where: { organizationId: alexLease.organizationId, id: { not: alexLease.unitId } },
  });
  await prisma.maintenanceRequest.upsert({
    where: { id: 'e2e-tenant-repairs-other' },
    update: {},
    create: {
      id: 'e2e-tenant-repairs-other',
      organizationId: alexLease.organizationId,
      propertyId: unit.propertyId,
      unitId: unit.id,
      title: otherTitle,
    },
  });
}

test('repairs require a tenant session', async ({ page }) => {
  for (const path of ['/repairs', '/repairs/new']) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/sign-in/);
  }
});

test('Alex reports a repair with a photo, then follows the manager status change', async ({
  browser,
  page,
}) => {
  await seedOtherUnitRepair();
  await signIn(page, tenantEmail, tenantPassword, /\/home$/);
  await page.goto('/repairs');
  await expect(page.getByRole('heading', { name: 'Repairs', level: 1 })).toBeVisible();
  await expect(page.getByText(otherTitle)).toHaveCount(0);
  await page.getByRole('link', { name: 'Report a repair', exact: true }).click();
  await expect(page).toHaveURL(/\/repairs\/new$/);

  const title = `Bathroom fan rattles ${Date.now()}`;
  await page.getByText('Power', { exact: true }).click();
  await page.getByText('Bathroom', { exact: true }).click();
  await page
    .getByRole('textbox', { name: 'What happened?' })
    .fill(`${title}. It started on Monday.`);
  await page
    .getByLabel('Choose photos')
    .setInputFiles({ name: 'fan.png', mimeType: 'image/png', buffer: PNG });
  await expect(page.getByRole('img', { name: 'fan.png' })).toBeVisible();
  await page.getByText('Today', { exact: true }).click();
  await page.getByRole('switch', { name: 'Come in if I’m out' }).click();
  await page.screenshot({ path: 'test-results/tenant-repair-form.png', fullPage: true });
  await page.getByRole('button', { name: 'Send', exact: true }).click();

  await expect(page).toHaveURL(/\/repairs\?notice=submitted/);
  await expect(page.getByText('Repair reported.')).toBeVisible();
  const card = page.locator('article').filter({ hasText: title });
  await expect(card.getByRole('heading', { name: title, exact: true })).toBeVisible();
  for (const words of ['Received', 'Power', 'Bathroom', `${title}. It started on Monday.`])
    await expect(card).toContainText(words);
  await expect(card.getByRole('img', { name: `${title}, photo 1` })).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  await page.screenshot({ path: 'test-results/tenant-repair-sent.png', fullPage: true });
  const saved = await prisma.maintenanceRequest.findFirstOrThrow({ where: { title } });
  expect(saved).toMatchObject({ unitId: 'seed-unit-maple-11', priority: 'HIGH' });
  expect(saved.description).toContain('I need to be home');

  // The manager sees it on the board and moves it along.
  const managerContext = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const manager = await managerContext.newPage();
  await signIn(manager, managerEmail, managerPassword, /\/dashboard$/);
  await manager.goto('/maintenance');
  const ticket = manager.locator('article').filter({ hasText: title });
  await expect(ticket).toBeVisible();
  await ticket.getByRole('link').click();
  await manager.getByRole('combobox', { name: 'Status', exact: true }).selectOption('IN_PROGRESS');
  await manager.getByRole('button', { name: 'Save changes', exact: true }).first().click();
  await expect(
    manager.getByRole('status').filter({ hasText: 'Repair saved.' }).first(),
  ).toBeVisible();
  const comment = manager.getByRole('textbox', { name: 'Comment to Alex', exact: true });
  await comment.fill('Vendor visit confirmed.');
  await manager.getByRole('button', { name: 'Post comment', exact: true }).click();
  // The box has the same words in it until the comment is saved.
  await expect(comment).toHaveValue('');
  await expect(manager.getByText('Vendor visit confirmed.', { exact: true })).toBeVisible();
  await manager.goto('/maintenance');
  const column = manager.getByRole('region', { name: 'In progress' });
  await expect(column.locator('article').filter({ hasText: title })).toBeVisible();
  await managerContext.close();

  await page.goto('/repairs');
  const updated = page.locator('article').filter({ hasText: title });
  await expect(updated.getByText('In progress').first()).toBeVisible();
  await expect(updated.getByText('Manager: Vendor visit confirmed.')).toBeVisible();
  await expect(page.getByText(otherTitle)).toHaveCount(0);
  await page.screenshot({ path: 'test-results/tenant-repair-status.png', fullPage: true });

  await updated.getByLabel(`Add a comment to ${title}`).fill('Thanks, I will be home.');
  await updated.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByText('Comment added.')).toBeVisible();
  await expect(
    page.locator('article').filter({ hasText: title }).getByText('You: Thanks, I will be home.'),
  ).toBeVisible();

  // Once it is done it is folded away, and the link in the email opens it there.
  await prisma.maintenanceRequest.update({
    where: { id: saved.id },
    data: { status: 'DONE', completedAt: new Date() },
  });
  await page.goto('/home');
  await expect(page.getByText(title)).toHaveCount(0);
  await page.goto('/repairs');
  const done = page.locator(`#request-${saved.id}`);
  await expect(done.getByText(title, { exact: true })).toBeVisible();
  await expect(done.getByText('Manager: Vendor visit confirmed.')).toBeHidden();
  await page.goto('/home');
  await page.goto(`/repairs#request-${saved.id}`);
  await expect(done.getByText('Manager: Vendor visit confirmed.')).toBeVisible();
  await expect(done).toBeInViewport();
});
