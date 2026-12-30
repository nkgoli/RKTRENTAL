import { expect, test, type Page } from '@playwright/test';
import { connect } from '../../src/lib/db/connect';
import { days, monthName, sampleLease, shortDate } from '../support/sample-lease';

/**
 * Tenant home and lease at phone width (390px) against the seeded demo database (Alex Rivera).
 */
const prisma = connect();
test.use({ viewport: { width: 390, height: 844 } });
test.afterAll(async () => prisma.$disconnect());

const tenantEmail = 'alex.rivera@email.com';
const tenantPassword = process.env.ROCKETRENTAL_DEMO_TENANT_PASSWORD ?? 'AlexDemo#2026';
const managerEmail = 'jordan.mills@rocketrental.example';
const managerPassword = process.env.ROCKETRENTAL_DEMO_MANAGER_PASSWORD ?? 'JordanDemo#2026';
const otherLease = 'e2e-portal-other-lease';
const otherDoc = 'e2e-portal-other-doc';
const month = monthName(days.first(0));

async function signIn(page: Page, email = tenantEmail, password = tenantPassword) {
  await page.goto('/sign-in');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(email === tenantEmail ? /\/home$/ : /\/dashboard$/);
}
const part = (page: Page, name: string) => page.getByRole('region', { name, exact: true });

/** A second tenant's lease and document, so the refusal is against real data. */
async function seedOtherTenant() {
  const alexLease = await prisma.lease.findUniqueOrThrow({ where: { id: 'seed-lease-maple-11' } });
  const { organizationId, startDate, endDate } = alexLease;
  const unit = await prisma.unit.findFirstOrThrow({
    where: { organizationId, id: { not: alexLease.unitId }, leases: { none: {} } },
  });
  await prisma.tenant.upsert({
    where: { id: 'e2e-portal-other-tenant' },
    update: {},
    create: { id: 'e2e-portal-other-tenant', organizationId, name: 'Robin Other' },
  });
  await prisma.lease.upsert({
    where: { id: otherLease },
    update: {},
    create: {
      id: otherLease,
      organizationId,
      unitId: unit.id,
      startDate,
      endDate,
      monthlyRent: '1200.00',
      deposit: '1200.00',
      status: 'ACTIVE',
    },
  });
  await prisma.leaseTenant.upsert({
    where: { leaseId_tenantId: { leaseId: otherLease, tenantId: 'e2e-portal-other-tenant' } },
    update: {},
    create: {
      leaseId: otherLease,
      tenantId: 'e2e-portal-other-tenant',
      organizationId,
      isPrimary: true,
    },
  });
  await prisma.document.upsert({
    where: { id: otherDoc },
    update: {},
    create: {
      id: otherDoc,
      organizationId,
      leaseId: otherLease,
      kind: 'LEASE',
      name: 'Robin lease.pdf',
      storageKey: 'e2e/tenant-portal/other-lease.pdf',
      sizeBytes: 100,
      mimeType: 'application/pdf',
    },
  });
}

test('tenant home and lease require a tenant session', async ({ page }) => {
  for (const path of ['/home', '/lease']) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/sign-in/);
  }
});

test('Alex Rivera sees how everything stands, and gets to all of it and back', async ({ page }) => {
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Maple Court 4B', level: 1 })).toBeVisible();
  for (const [name, address] of [
    ['Call RocketRental Demo', 'tel:5125550120'],
    [/^Messages/, '/messages'],
  ] as const)
    await expect(page.getByRole('link', { name })).toHaveAttribute('href', address);
  // Which of the two it is depends on the day this runs.
  const rent = page.getByRole('region', { name: new RegExp(`^${month} is (due|late)$`) });
  await expect(rent).toContainText('$1,850');
  await expect(part(page, 'Lease')).toContainText('$1,850 a month');
  const repair = part(page, 'Repairs').getByRole('paragraph').filter({ hasText: 'Kitchen sink' });
  await expect(repair).toContainText('Received');
  await expect(part(page, 'Payments').getByRole('listitem').first()).toContainText(
    `${monthName(days.first(-1))} rent`,
  );
  await expect(part(page, 'Files').getByRole('link')).toHaveText([
    'All',
    'Receipts',
    'Move-in inspection',
    'Signed lease agreement',
  ]);
  // The whole screen fits a 390px column without sideways scrolling.
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  await page.screenshot({ path: 'test-results/tenant-home.png', fullPage: true });

  for (const [link, address, title] of [
    [`Pay ${month}`, /\/pay$/, 'Payments'],
    ['Open the lease', /\/lease$/, 'Lease'],
    ['Kitchen sink leak', /\/repairs#request-seed-request-maple-4b$/, 'Repairs'],
    ['All repairs', /\/repairs$/, 'Repairs'],
    ['Report a repair', /\/repairs\/new$/, 'Report a repair'],
    ['All payments', /\/pay#receipts$/, 'Payments'],
    ['All files', /\/lease#documents$/, 'Lease'],
  ] as const) {
    await page.getByRole('link', { name: link, exact: true }).click();
    await expect(page).toHaveURL(address);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
    await page.getByRole('link', { name: 'Back', exact: true }).click();
    await expect(page).toHaveURL(/\/home$/);
  }
});

test('Alex opens the lease, previews and downloads a document, and is refused another tenant file', async ({
  page,
}) => {
  await seedOtherTenant();
  await signIn(page);
  await page.goto('/lease');
  await expect(page.getByRole('heading', { name: 'Lease', level: 1 })).toBeVisible();
  const lease = part(page, 'Maple Court 4B');
  const { startDate, endDate } = await sampleLease();
  await expect(lease.getByRole('definition')).toContainText([
    '$1,850 a month',
    `${shortDate(startDate)} – ${shortDate(endDate)}`,
    '$1,850',
    'Alex Rivera, Casey Rivera',
    'RocketRental Demo',
  ]);
  const photo = part(page, 'Photos').getByRole('button', { name: 'View Living room' });
  await photo.click();
  const large = page.getByRole('dialog', { name: 'Living room' });
  await expect(large).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(large).toBeHidden();
  await expect(photo).toBeFocused();
  await page.screenshot({ path: 'test-results/tenant-lease.png', fullPage: true });

  // Preview serves the tenant's own signed lease inline (headless Chromium has no PDF viewer,
  // so check the link and fetch it with the session instead of opening a tab).
  const files = part(page, 'Files');
  // The newest first. Their photo ID stays with the manager.
  await expect(files.getByRole('listitem')).toContainText([
    'Move-in inspection.pdf',
    'Signed lease agreement.pdf',
  ]);
  await expect(files.getByRole('listitem')).toHaveCount(2);
  const preview = files.getByRole('link', { name: /Preview Signed lease/ });
  await expect(preview).toHaveAttribute('target', '_blank');
  const previewUrl = await preview.getAttribute('href');
  expect(previewUrl).toMatch(/^\/api\/files\/[^/]+\/preview$/);
  const own = await page.request.get(previewUrl!);
  expect(own.status()).toBe(200);
  expect(own.headers()['content-type']).toBe('application/pdf');
  expect(own.headers()['content-disposition']).toContain('inline');
  const download = page.waitForEvent('download');
  await files.getByRole('link', { name: /Download Signed lease/ }).click();
  expect((await download).suggestedFilename()).toMatch(/Signed.*lease/i);

  // Another tenant's document is refused for preview and download.
  for (const kind of ['preview', 'download']) {
    const res = await page.request.get(`/api/files/${otherDoc}/${kind}`);
    expect(res.status()).toBe(403);
  }
  const refused = await page.goto(`/api/files/${otherDoc}/preview`);
  expect(refused?.status()).toBe(403);
});

test('a manager says at which number tenants can call when the company doesn’t', async ({
  browser,
  page,
}) => {
  const where = { id: 'seed-rocket-rental' };
  const { address, phone, email } = await prisma.organization.findUniqueOrThrow({ where });
  const logo = await prisma.companyLogo.findFirstOrThrow({ where: { organizationId: where.id } });
  const manager = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const office = await manager.newPage();
  await signIn(office, managerEmail, managerPassword);
  await signIn(page);
  const call = page.getByRole('link', { name: 'Call Jordan Mills' });
  const change = async (from: string, to: string) => {
    const menu = office.getByRole('button', { name: 'Account menu · JM' });
    await menu.click();
    await office.getByRole('button', { name: /^Your details/ }).click();
    const dialog = office.getByRole('dialog', { name: 'Your details' });
    await expect(dialog.getByRole('textbox', { name: 'Phone' })).toHaveValue(from);
    await dialog.getByRole('textbox', { name: 'Phone' }).fill(to);
    await dialog.getByRole('button', { name: 'Save' }).click();
    return { dialog, menu };
  };
  try {
    const company = page.getByRole('link', { name: 'Call RocketRental Demo' });
    await expect(company).toHaveAttribute('href', 'tel:5125550120');
    await prisma.organization.update({ where, data: { phone: null } });
    await page.reload();
    await expect(company).toHaveAttribute('href', 'tel:5125550100');
    // It says nothing of itself but its name.
    await prisma.organization.update({ where, data: { address: null, email: null } });
    await prisma.companyLogo.delete({ where: { id: logo.id } });

    const { dialog, menu } = await change('(512) 555-0100', '12');
    await expect(dialog.getByRole('alert')).toHaveText('Enter a valid phone number.');
    await page.reload();
    await expect(call).toHaveAttribute('href', 'tel:5125550100');

    await dialog.getByRole('textbox', { name: 'Phone' }).fill('+1 512 555 0123');
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(dialog).toBeHidden();
    await expect(menu).toBeFocused();
    await page.reload();
    await expect(call).toHaveAttribute('href', 'tel:+15125550123');
    await page.goto('/lease');
    await expect(page.getByRole('link', { name: '+1 512 555 0123' })).toBeVisible();

    // They are still signed in, and can take it away again.
    await office.goto('/properties');
    await expect(office).toHaveURL(/\/properties$/);
    await expect((await change('+1 512 555 0123', '')).dialog).toBeHidden();
    await page.goto('/home');
    await expect(page.getByRole('link', { name: /^Messages/ })).toBeVisible();
    await expect(call).toHaveCount(0);
  } finally {
    await prisma.organization.update({ where, data: { address, phone, email } });
    await prisma.companyLogo.upsert({ where: { id: logo.id }, create: logo, update: {} });
    // Without `updatedAt`, which would sign them out everywhere.
    await prisma.$executeRaw`UPDATE "User" SET phone = '(512) 555-0100' WHERE id = 'seed-jordan-mills'`;
    await manager.close();
  }
});

/** A page as on a slow phone: it can be used already, and its script arrives when `ready` is called. */
async function openSlowly(page: Page, address: string): Promise<{ ready: () => Promise<void> }> {
  const scripts = /\/_next\/static\/.+\.js/;
  let arrive = () => {};
  const arrived = new Promise<void>((resolve) => (arrive = resolve));
  await page.route(scripts, async (route) => {
    await arrived;
    await route.continue();
  });
  await page.goto(address, { waitUntil: 'commit' });
  return {
    ready: async () => {
      arrive();
      await page.waitForLoadState('load');
      await page.unroute(scripts);
    },
  };
}

test('what somebody enters before a page is ready stays', async ({ page }) => {
  const signingIn = await openSlowly(page, '/sign-in');
  const email = page.getByLabel('Email address');
  await email.fill(tenantEmail);
  await page.getByLabel('Password', { exact: true }).fill(tenantPassword);
  await signingIn.ready();
  // The first thing that changes draws the form anew.
  await expect(async () => {
    await page.getByRole('button', { name: 'Show characters' }).click({ timeout: 1000 });
    await expect(page.getByRole('button', { name: 'Hide characters' })).toBeVisible();
  }).toPass();
  await expect(email).toHaveValue(tenantEmail);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(/\/home$/);

  const reporting = await openSlowly(page, '/repairs/new');
  for (const answer of ['Water', 'Kitchen', 'Now'])
    await page.getByText(answer, { exact: true }).click();
  await reporting.ready();
  await expect(page.getByRole('main').getByRole('status')).toContainText('Call');
  await page.getByRole('textbox', { name: 'What happened?' }).fill('No water at all.');
  for (const answer of ['Water', 'Kitchen', 'Now'])
    await expect(page.getByRole('radio', { name: answer, exact: true })).toBeChecked();

  const paying = await openSlowly(page, '/pay');
  await page.getByRole('radio', { name: /^Credit card/ }).check();
  await page.getByRole('textbox', { name: 'Amount' }).fill('100');
  await paying.ready();
  await page.getByRole('button', { name: 'Pay $102.90', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Confirm payment' })).toContainText('Credit card');
});
