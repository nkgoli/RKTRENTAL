import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { PrismaClient } from '@prisma/client';
import { fits, ready, seen } from '../lease-create/editor';

/** A landlord nobody knows yet opens an account, all the way to their first home and tenants. */

const client = new PrismaClient();
test.afterAll(() => client.$disconnect());

const PASSWORD = 'ErinDemo#2026-first';

for (const [device, width] of [
  ['computer', 1280],
  ['phone', 390],
] as const) {
  test.describe(device, () => {
    test.use({ viewport: { width, height: 844 } });

    test('signs up by email and takes the first steps', async ({ page }) => {
      test.setTimeout(90_000);
      const email = `erin-${randomUUID()}@example.test`;
      await page.goto('/sign-in');
      await page.getByRole('link', { name: 'Create an account' }).click();
      await expect(page.getByRole('heading', { name: 'Create an account' })).toBeVisible();
      await seen(page);
      await fits(page);
      const next = page.getByRole('button', { name: 'Continue' });
      await next.click();
      await expect(page.getByText('Enter your name.')).toBeVisible();
      await expect(page.getByLabel('Name')).toBeFocused();
      await seen(page);
      await page.getByLabel('Name').fill('Erin Oakes');
      await page.getByLabel('Email address').fill(email);
      await page.getByLabel(/^Company/).fill('Oakes Homes');
      await next.click();
      await expect(page.getByRole('heading', { name: 'Check your inbox' })).toBeVisible();
      await expect(page.getByText(email)).toBeVisible();
      await seen(page);
      await fits(page);

      // The email a sandbox keeps, and the page its button leads to.
      const [mail] = await Promise.all([
        page.waitForEvent('popup'),
        page.getByRole('link', { name: 'View email' }).click(),
      ]);
      await expect(mail.getByRole('heading', { level: 1 })).toHaveText(
        'Finish creating your account',
      );
      await seen(mail);
      await fits(mail);
      const button = mail.frameLocator('iframe').getByRole('link', { name: 'Continue' });
      const link = (await button.getAttribute('href'))!;
      await mail.close();
      await page.goto(link);
      await expect(page.getByRole('heading', { name: 'Welcome, Erin Oakes' })).toBeVisible();
      await seen(page);
      await fits(page);
      expect(await client.user.count({ where: { email } })).toBe(0);
      await page.getByLabel('Choose a password').fill(PASSWORD);
      await page.getByRole('button', { name: 'Create account' }).click();
      await expect(page).toHaveURL(/\/dashboard$/);

      // The first home needs its address and nothing else.
      const steps = page.getByRole('region', { name: 'First steps' });
      await expect(steps.getByRole('listitem')).toHaveText([
        /^Your first home/,
        'Your tenants',
        'Online payments',
      ]);
      await seen(page);
      await fits(page);
      await steps.getByRole('link', { name: 'Add a home' }).click();
      await page.getByLabel('Street address').fill('12 Oak Street');
      await page.getByLabel('City').fill('Austin');
      await page.getByLabel('State').fill('TX');
      await page.getByLabel('ZIP').fill('78704');
      await seen(page);
      await fits(page);
      await page.getByRole('button', { name: 'Add home' }).click();
      await expect(page.getByText('Home added')).toBeVisible();
      await expect(page).toHaveURL(/\/dashboard$/);
      await expect(steps.getByRole('listitem').first()).toHaveText('Your first homeDone');
      await seen(page);
      await fits(page);
      const { organizationId, organization, passwordHash } = await client.user.findFirstOrThrow({
        where: { email },
        select: {
          passwordHash: true,
          organizationId: true,
          organization: { select: { name: true, properties: { select: { name: true } } } },
        },
      });
      expect(organization).toEqual({
        name: 'Oakes Homes',
        properties: [{ name: '12 Oak Street' }],
      });
      expect(passwordHash).not.toContain(PASSWORD);

      // Tenants who live there already come with the lease they signed on paper.
      await steps.getByRole('link', { name: 'Add signed lease' }).click();
      const home = page.getByRole('complementary', { name: '12 Oak Street' });
      const save = home.getByRole('button', { name: 'Save tenant' });
      await expect(home.getByLabel('Name')).toBeFocused();
      await save.click();
      await expect(home.getByText('Enter a name.')).toBeVisible();
      await expect(home.getByLabel('Name')).toBeFocused();
      await seen(page);
      const year = new Date().getUTCFullYear();
      const dana = `dana-${randomUUID()}@example.test`;
      await home.getByLabel('Name').fill('Dana Whitfield');
      await home.getByLabel('Email', { exact: true }).fill(dana);
      await home.getByLabel('Starts').fill(`${year - 1}-02-01`);
      await home.getByLabel('Ends').fill(`${year + 1}-01-31`);
      await home.getByLabel('Each month').fill('1850');
      await home.getByLabel('Deposit', { exact: true }).fill('1500');
      await home.getByLabel('Upload lease').setInputFiles({
        name: 'Whitfield lease.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('%PDF-1.4\n%%EOF'),
      });
      await home.getByLabel('Email them a login').check();
      await seen(page);
      await fits(page);
      await save.click();
      await expect(page.getByText('Tenant added')).toBeVisible();
      await expect(home.getByText(dana)).toBeVisible();
      const lease = await client.lease.findFirstOrThrow({
        where: { organizationId },
        include: { documents: true, charges: true, payments: true },
      });
      expect(lease).toMatchObject({ status: 'ACTIVE', eSignStatus: 'SIGNED_ELSEWHERE' });
      expect(lease.documents.map(({ name }) => name)).toEqual(['Whitfield lease.pdf']);
      // The deposit is held. Rent begins with the next first of a month, and that can be today.
      expect(lease.charges.map(({ kind }) => kind).toSorted()).toEqual(
        new Date().getUTCDate() === 1 ? ['DEPOSIT', 'RENT'] : ['DEPOSIT'],
      );
      expect(lease.payments.map(({ amount }) => Number(amount))).toEqual([1500]);
      expect(await client.user.count({ where: { email: dana, role: 'TENANT' } })).toBe(1);
      const view = page.getByRole('link', { name: 'View', exact: true });
      const at = (await view.getAttribute('href'))!;
      await home.getByRole('button', { name: 'Close' }).click();
      await expect(steps.getByRole('listitem')).toHaveText([
        'Your first homeDone',
        'Your tenantsDone',
        'Online paymentsSet up',
      ]);
      await seen(page);
      await fits(page);

      // A mistake can be taken back, with everything that came with it.
      await page.goto(`${at}?tab=agreement`);
      await expect(page.getByRole('region', { name: 'Lease agreement' })).toContainText(
        'Whitfield lease.pdf',
      );
      await seen(page);
      await fits(page);
      await page.getByRole('button', { name: 'Remove lease' }).click();
      const question = page.getByRole('dialog', { name: 'Remove this lease?' });
      await expect(question).toContainText('Its tenant, charges and files go too.');
      await seen(page);
      await question.getByRole('button', { name: 'Remove lease' }).click();
      await expect(page.getByText('Lease removed.')).toBeVisible();
      await expect(home.getByRole('button', { name: 'Add tenants' })).toBeVisible();
      for (const left of [
        await client.lease.count({ where: { organizationId } }),
        await client.tenant.count({ where: { organizationId } }),
        await client.user.count({ where: { email: dana } }),
        await client.document.count({ where: { organizationId } }),
      ])
        expect(left).toBe(0);

      // Whoever has nobody to choose from writes the tenant down in the lease.
      await page.goto('/dashboard');
      await steps.getByRole('link', { name: 'Write lease' }).click();
      await ready(page);
      const someone = page.getByRole('form', { name: 'New tenant' });
      await someone.getByLabel('Name').fill('Dana Whitfield');
      await someone.getByLabel('Email').fill(dana);
      await seen(page);
      await fits(page);
      await someone.getByRole('button', { name: 'Add tenant' }).click();
      await expect(page.getByRole('list', { name: 'Selected tenants' })).toContainText(dana);
      await expect(page.getByRole('heading', { level: 1 })).toContainText('Dana Whitfield');
      await seen(page);

      // The link opened one account, and that is all it does.
      await page.goto(link);
      await expect(page.getByRole('heading', { name: 'This link no longer works' })).toBeVisible();
      await page.context().clearCookies();
      await page.goto('/sign-up');
      await page.getByLabel('Name').fill('Erin Oakes');
      await page.getByLabel('Email address').fill(email.toUpperCase());
      await page.getByRole('button', { name: 'Continue' }).click();
      const [second] = await Promise.all([
        page.waitForEvent('popup'),
        page.getByRole('link', { name: 'View email' }).click(),
      ]);
      await expect(second.getByRole('heading', { level: 1 })).toHaveText(
        'You already have an account',
      );
      await seen(second);
      await second.close();
    });
  });
}
