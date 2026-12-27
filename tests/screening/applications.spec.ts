import { Prisma } from '@prisma/client';
import { expect, test, type Page } from '@playwright/test';
import { connect } from '../../src/lib/db/connect';
import { fits, seen } from '../lease-create/editor';

const prisma = connect();
const managerEmail = 'jordan.mills@rocketrental.example';
const managerPassword = process.env.ROCKETRENTAL_DEMO_MANAGER_PASSWORD ?? 'JordanDemo#2026';
const oliviaId = 'seed-application-olivia';

async function signIn(page: Page) {
  await page.goto('/sign-in');
  await page.getByLabel('Email address').fill(managerEmail);
  await page.getByLabel('Password').fill(managerPassword);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

async function openApplications(page: Page, applicationId: string) {
  const url = `/applications?applicant=${applicationId}`;
  try {
    await page.goto(url);
  } catch (error) {
    if (!(error instanceof Error) || !error.message.includes('net::ERR_ABORTED')) throw error;
    await page.goto(url);
  }
}

/** The page can show other status messages next to the one about this action. */
const said = (page: Page, text: string) =>
  expect(page.getByRole('status').filter({ hasText: text })).toBeVisible();

/** Nobody has decided on her. */
async function undecided() {
  const reset = await prisma.application.updateMany({
    where: { id: oliviaId },
    data: {
      ...{ status: 'REVIEW', decisionReason: null, decidedBy: null, decidedAt: null },
      declineLetter: Prisma.DbNull,
    },
  });
  expect(reset.count).toBe(1);
  await prisma.emailDelivery.deleteMany({ where: { eventKey: `decline:${oliviaId}` } });
}

test.afterAll(async () => {
  await prisma.$disconnect();
});

test('manager runs screening and approves Olivia Reed', async ({ page }, testInfo) => {
  await undecided();
  await signIn(page);
  await openApplications(page, oliviaId);
  await expect(page.getByRole('heading', { name: 'Olivia Reed' })).toBeVisible();
  await expect(page.getByText('FCRA consent recorded')).toBeVisible();

  await page.getByRole('button', { name: 'Run screening again' }).click();
  await said(page, 'Screening request sent');
  await expect(page.getByText('742', { exact: true })).toBeVisible();
  await expect(page.getByText('Background check')).toBeVisible();
  await expect(page.getByText('Eviction check')).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath('olivia-screening-complete.png'),
    fullPage: true,
  });

  await page.getByRole('button', { name: 'Approve' }).click();
  await said(page, 'Applicant approved');
  // An approved applicant becomes a tenant before there is a lease.
  await expect(page.getByRole('button', { name: 'Promote to tenant' })).toBeEnabled();
  expect(await prisma.application.findUniqueOrThrow({ where: { id: oliviaId } })).toMatchObject({
    status: 'APPROVED',
    decisionReason: 'criteria-met',
    decidedBy: 'seed-jordan-mills',
    decidedAt: expect.any(Date),
  });
  await page.screenshot({
    path: testInfo.outputPath('olivia-approved.png'),
    fullPage: true,
  });
  await undecided();
});

test('screening stays blocked until the applicant records FCRA consent', async ({ page }) => {
  await signIn(page);
  await openApplications(page, 'seed-application-rohan');
  await expect(page.getByRole('heading', { name: 'Rohan Das' })).toBeVisible();
  await expect(page.getByText('FCRA consent required')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Run screening' })).toBeDisabled();
});

test('screening and declining keep the property and unit scope', async ({ page }) => {
  await undecided();
  const olivia = await prisma.application.findUniqueOrThrow({
    where: { id: oliviaId },
    include: { unit: true },
  });
  const scope = { propertyId: olivia.unit.propertyId, unitId: olivia.unitId };

  await signIn(page);
  await page.goto(
    `/applications?propertyId=${scope.propertyId}&unitId=${scope.unitId}&applicant=${oliviaId}`,
  );
  await page.getByRole('button', { name: 'Run screening again' }).click();
  await said(page, 'Screening request sent');
  await expect(page).toHaveURL(new RegExp(`propertyId=${scope.propertyId}`));
  await expect(page).toHaveURL(new RegExp(`unitId=${scope.unitId}`));

  await page.getByRole('button', { name: 'Decline', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Decline Olivia Reed' });
  // The report was ordered here, so whoever made it is known.
  const letter = dialog.getByRole('region', { name: 'Letter' });
  await expect(letter).toContainText('Sandbox Screening');
  await expect(dialog.getByRole('checkbox', { name: /^Report by/ })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Credit' }).click();
  await expect(letter).toContainText('Your credit score');
  await seen(page);
  await dialog.getByRole('button', { name: 'Decline and email' }).click();
  await said(page, 'Declined, email not sent');
  await expect(page).toHaveURL(new RegExp(`propertyId=${scope.propertyId}`));
  await expect(page).toHaveURL(new RegExp(`unitId=${scope.unitId}`));
  await expect(page.getByRole('heading', { name: /^Declined \w{3} \d+, \d{4}$/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Approve' })).toHaveCount(0);

  // It can be read again, and so can the email that was kept instead of being sent.
  await page.getByRole('button', { name: 'Letter' }).click();
  const read = page.getByRole('dialog', { name: 'Letter to Olivia Reed' });
  await expect(read).toContainText('Sandbox Screening');
  await expect(read.getByRole('button', { name: 'Email' })).toHaveCount(0);
  await seen(page);
  await fits(page);
  await page.keyboard.press('Escape');
  const kept = await page
    .getByRole('link', { name: 'View email to Olivia Reed' })
    .getAttribute('href');
  await page.goto(kept!);
  await expect(page.getByText('olivia.reed@example.com')).toBeVisible();
  await expect(page.frameLocator('iframe').getByText('Sandbox Screening').first()).toBeVisible();
  await undecided();
});
