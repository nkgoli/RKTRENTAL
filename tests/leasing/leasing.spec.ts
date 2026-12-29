import { expect, test, type Page } from '@playwright/test';
import { hashPassword } from '../../src/lib/auth/password';
import { connect } from '../../src/lib/db/connect';
import { nextLeaseStart } from '../../src/lib/leases/core';
import { office, PASSWORD } from '../homes/office';
import { fits, ready, saved, seen, signInTo } from '../lease-create/editor';

/** From a home without tenants to its next lease, and from a lease that ends to the next one. */
const db = connect();
test.afterAll(() => db.$disconnect());

const beside = (page: Page, no: string) =>
  page.getByRole('complementary', { name: `Maple Court ${no}` });
const row = (page: Page, group: string, no: string) =>
  page
    .getByRole('region', { name: group })
    .getByRole('listitem')
    .filter({ has: page.locator('a[data-home]', { hasText: no }) });
/** As a person sees it, and as an accessibility check does. */
async function check(page: Page) {
  await seen(page);
  await fits(page);
}
const day = (date: Date) => date.toISOString().slice(0, 10);

for (const [width, height] of [
  [1440, 900],
  [390, 844],
])
  test.describe(`leasing at ${width}px`, () => {
    test.use({ viewport: { width, height } });
    /** On a phone the panel covers the list. */
    const leave = async (page: Page, no: string) => {
      await beside(page, no).getByRole('button', { name: 'Close' }).click();
      await expect(beside(page, no)).toHaveCount(0);
    };

    test('a vacant home gets an applicant, their report, and a lease', async ({
      page,
      browser,
    }) => {
      const { email, vacant, organizationId } = await office(db);
      await signInTo(page, '/leasing', email, PASSWORD);
      await expect(row(page, 'To fill', '1B')).toContainText('Vacant');
      await check(page);

      await row(page, 'To fill', '1B').getByRole('link').click();
      const home = beside(page, '1B');
      await home.getByRole('button', { name: 'Invite' }).click();
      await home.getByRole('button', { name: 'Send invitation' }).click();
      await expect(home.getByRole('textbox', { name: 'Full name' })).toHaveAttribute(
        'aria-invalid',
        'true',
      );
      await check(page);
      await home.getByRole('textbox', { name: 'Full name' }).fill('Priya Raman');
      await home.getByRole('textbox', { name: 'Email' }).fill('priya@example.test');
      await home.getByRole('button', { name: 'Send invitation' }).click();
      await expect(page.getByText('Invitation recorded, not sent')).toBeVisible();
      await home.getByRole('link', { name: 'Priya Raman' }).click();
      await expect(page).toHaveURL(/\/applications\/invitations\//);
      await check(page);
      const link = await page.getByRole('textbox', { name: /link/i }).inputValue();

      // Whoever is asked needs no sign-in for it.
      const theirs = await browser.newContext({ viewport: { width: 390, height: 844 } });
      const phone = await theirs.newPage();
      await phone.goto(new URL(link).pathname);
      await expect(phone.getByRole('heading', { name: 'Rental application' })).toBeVisible();
      await phone.getByRole('button', { name: 'Apply' }).click();
      await expect(phone.getByText('Enter a phone number.')).toBeVisible();
      await expect(phone.getByRole('textbox', { name: 'Phone' })).toBeFocused();
      await check(phone);
      await phone.getByRole('textbox', { name: 'Phone' }).fill('(512) 555-0199');
      await phone.getByRole('textbox', { name: 'Monthly income before taxes' }).fill('5,200');
      const movesIn = day(new Date(Date.now() + 20 * 86_400_000));
      await phone.getByLabel('Moving in').fill(movesIn);
      await phone.getByRole('button', { name: 'Save draft' }).click();
      await expect(phone.getByText('Draft saved. This link opens it again.')).toBeVisible();
      await phone.reload();
      await expect(phone.getByRole('textbox', { name: 'Phone' })).toHaveValue('(512) 555-0199');
      await phone.getByRole('checkbox', { name: 'These details are accurate' }).check();
      await phone.getByRole('button', { name: 'Apply' }).click();
      await expect(phone.getByRole('heading', { name: 'Application received' })).toBeVisible();
      await check(phone);
      await theirs.close();

      await page.goto('/leasing');
      await expect(row(page, 'To fill', '1B')).toContainText('Applied · 1 applicant');
      await page.getByRole('button', { name: 'Review: Maple Court 1B' }).click();
      const cell = (name: string) => home.getByRole('row', { name }).getByRole('cell');
      await expect(cell('Income')).toHaveText('2.7× rent');
      await home.getByRole('button', { name: 'Your rules' }).click();
      await home.getByRole('textbox', { name: 'Lowest income' }).fill('3');
      await home.getByRole('button', { name: 'Save' }).click();
      await expect(cell('Income')).toHaveText('2.7× rent, outside your rules');
      await check(page);

      await home.getByRole('button', { name: 'Add report: Priya Raman' }).click();
      await home.getByRole('textbox', { name: 'Credit score' }).fill('731');
      await home.getByRole('combobox', { name: 'Background' }).selectOption('Clear');
      await home.getByRole('button', { name: 'Save report' }).click();
      const agreed = home.getByRole('checkbox', {
        name: 'Priya Raman agreed to a screening report',
      });
      await expect(agreed).toBeFocused();
      await check(page);
      await agreed.check();
      await home.getByRole('button', { name: 'Save report' }).click();
      await expect(page.getByText('Report saved')).toBeVisible();
      await expect(cell('Credit')).toHaveText('731');
      await home.getByRole('button', { name: 'Choose: Priya Raman' }).click();
      await expect(home.getByRole('button', { name: 'Chosen: Priya Raman' })).toBeVisible();
      await check(page);
      expect(
        await db.application.findFirstOrThrow({ where: { organizationId, unitId: vacant } }),
      ).toMatchObject({ status: 'APPROVED', decisionReason: 'criteria-exception' });

      await leave(page, '1B');
      await expect(row(page, 'To fill', '1B')).toContainText('Chosen · Today');
      await page.getByRole('button', { name: 'Write lease: Maple Court 1B' }).click();
      await expect(page).toHaveURL(new RegExp(`/leases/new\\?unit=${vacant}&tenant=`));
      await ready(page);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(
        'Maple Court 1B Priya Raman',
      );
      await expect(page.getByLabel('Starts')).toHaveValue(movesIn);
      await page.getByLabel('Deposit', { exact: true }).fill('1750');
      await saved(page);
      const draft = await db.lease.findFirstOrThrow({
        where: { organizationId, unitId: vacant, status: 'DRAFT' },
        include: { tenants: { include: { tenant: true } } },
      });
      expect(draft.tenants.map(({ tenant }) => tenant.name)).toEqual(['Priya Raman']);
      expect(day(draft.startDate)).toBe(movesIn);

      await page.getByRole('link', { name: 'Close' }).click();
      await expect(page).toHaveURL(new RegExp(`/leasing\\?home=${vacant}$`));
      await expect(home.getByText('Lease to finish')).toBeVisible();
      await expect(home.getByRole('link', { name: 'Open lease' })).toHaveAttribute(
        'href',
        `/leases/new?draft=${draft.id}`,
      );
      await check(page);
    });

    test('a lease that ends is offered again, and written once they agree', async ({ page }) => {
      const { email, ending, organizationId } = await office(db);
      await signInTo(page, '/leasing', email, PASSWORD);
      await expect(row(page, 'To renew', '1A')).toContainText('Ending');
      await page.getByRole('button', { name: 'Offer: Maple Court 1A' }).click();
      const home = beside(page, '1A');
      const rent = home.getByRole('textbox', { name: 'New rent' });
      await expect(rent).toHaveValue('1,850');
      await check(page);
      await rent.fill('');
      await home.getByRole('button', { name: 'Send offer' }).click();
      await expect(home.getByText('Enter the new rent.')).toBeVisible();
      await rent.fill('1,895');
      await home.getByRole('button', { name: 'Send offer' }).click();
      await expect(page.getByText('Offer recorded, not sent')).toBeVisible();
      await expect(home.getByText('$1,895').first()).toBeVisible();
      await check(page);
      expect(
        await db.emailDelivery.count({ where: { organizationId, kind: 'RENEWAL_OFFER' } }),
      ).toBe(1);

      await leave(page, '1A');
      await expect(row(page, 'To renew', '1A')).toContainText('Offered · Today');
      await row(page, 'To renew', '1A').getByRole('link').first().click();
      await home.getByRole('button', { name: 'Agreed' }).click();
      const write = home.getByRole('link', { name: 'Write lease' });
      await expect(write).toHaveAttribute('href', `/leases/new?renew=${ending.id}`);
      await check(page);

      // Today says the same.
      await page.goto('/dashboard');
      await expect(page.getByRole('region', { name: 'Now' })).toContainText('New lease agreed');
      await page.getByRole('link', { name: 'Write lease: Maple Court 1A' }).click();
      await ready(page);
      const { endDate } = await db.lease.findUniqueOrThrow({ where: { id: ending.id } });
      await expect(page.getByLabel('Starts')).toHaveValue(day(nextLeaseStart(endDate)));
      await expect(page.getByLabel('Each month')).toHaveValue('$1,895');
    });

    test('an offer made in person is written down, corrected and withdrawn', async ({ page }) => {
      const { email, organizationId, unitId } = await office(db).then(({ ending, ...rest }) => ({
        ...rest,
        unitId: ending.unitId,
      }));
      const mails = () =>
        db.emailDelivery.findMany({ where: { organizationId, kind: 'RENEWAL_OFFER' } });
      await signInTo(page, `/leasing?home=${unitId}`, email, PASSWORD);
      const home = beside(page, '1A');
      const pick = async (name: string) => {
        await home.getByLabel(/^More about/).click();
        await home.getByRole('button', { name, exact: true }).click();
      };
      const told = async (text: string) => {
        const toast = page.getByRole('status').filter({ hasText: text });
        await toast.getByRole('button', { name: 'Dismiss' }).click();
        await expect(toast).toHaveCount(0);
      };
      await home.getByRole('checkbox', { name: 'Email Kim Lee' }).uncheck();
      await check(page);
      await home.getByRole('button', { name: 'Save offer' }).click();
      await told('Offer saved');
      expect(await mails()).toEqual([]);

      await home.getByRole('button', { name: 'Agreed' }).click();
      await expect(home.getByRole('link', { name: 'Write lease' })).toBeVisible();
      await pick('Declined');
      await expect(home.getByRole('button', { name: 'Offer again' })).toBeVisible();
      await pick('Undo answer');
      await expect(home.getByRole('button', { name: 'Agreed' })).toBeVisible();

      await pick('Withdraw offer');
      const question = page.getByRole('dialog', { name: 'Withdraw the offer?' });
      await expect(question.getByRole('checkbox', { name: 'Email Kim Lee' })).toBeChecked();
      await check(page);
      await question.getByRole('button', { name: 'Withdraw offer' }).click();
      await told('Offer withdrawn, email not sent');
      await expect(home.getByRole('button', { name: 'Send offer' })).toBeVisible();
      await check(page);
      expect((await mails()).map(({ subject }) => subject)).toEqual([
        'Offer withdrawn: new lease for Maple Court · Unit 1A',
      ]);
      await leave(page, '1A');
      await expect(row(page, 'To renew', '1A')).toContainText('Ending');
    });

    test('applicants are told no: one after their report, the others once it is let', async ({
      page,
    }) => {
      const { email, vacant: unitId, organizationId, tenant, lease } = await office(db);
      const ids = new Map<string, string>();
      for (const [name, credit] of [
        ['Ann Fox', 731],
        ['Bo Li', null],
        ['Cy Diaz', 588],
      ] as const) {
        const about = {
          ...{ organizationId, unitId, applicantName: name, monthlyIncome: 6000 },
          applicantEmail: `${name.split(' ')[0].toLowerCase()}-${organizationId}@example.test`,
        };
        const written = {
          status: 'REVIEW' as const,
          consents: {
            create: { provider: 'outside', consentVersion: '1', consentedAt: new Date() },
          },
          reports: {
            create: {
              ...{ provider: 'outside', providerReference: `test:${organizationId}:${name}` },
              ...{ status: 'complete', completedAt: new Date(), summary: { creditScore: credit } },
            },
          },
        };
        const { id } = await db.application.create({ data: { ...about, ...(credit && written) } });
        ids.set(name, id);
      }
      await signInTo(page, `/leasing?home=${unitId}`, email, PASSWORD);
      const home = beside(page, '1B');
      await home.getByRole('button', { name: 'Decline: Cy Diaz' }).click();
      const dialog = page.getByRole('dialog', { name: 'Decline Cy Diaz' });
      const letter = dialog.getByRole('region', { name: 'Letter' });
      const decline = dialog.getByRole('button', { name: 'Decline and email' });
      await expect(decline).toBeDisabled();
      await dialog.getByRole('button', { name: 'Credit' }).click();
      await expect(letter.getByRole('listitem')).toHaveText(['Credit history']);
      await decline.click();
      // The law wants the company named that made the report.
      const company = dialog.getByRole('textbox', { name: 'Company' });
      await expect(company).toBeFocused();
      await expect(company).toHaveAttribute('aria-invalid', 'true');
      await check(page);
      await company.fill('Clearview Screening');
      await dialog.getByRole('textbox', { name: 'Phone' }).fill('512-555-0100');
      await dialog.getByRole('textbox', { name: 'Address' }).fill('100 Example St, Austin, TX');
      await dialog
        .getByRole('textbox', { name: 'What lowered it' })
        .fill('Too many late payments\nBalances are high');
      await expect(letter.getByRole('listitem')).toHaveText([
        ...['Credit history', 'Too many late payments', 'Balances are high'],
      ]);
      await expect(letter).toContainText('Clearview Screening');
      await check(page);
      await decline.click();
      await expect(page.getByText('Declined, email not sent')).toBeVisible();
      await expect(dialog).toHaveCount(0);
      await expect(home.getByRole('columnheader')).toHaveText(['Ann Fox', 'Bo Li']);
      expect(
        await db.application.findUniqueOrThrow({ where: { id: ids.get('Cy Diaz') } }),
      ).toMatchObject({ status: 'DECLINED', decisionReason: 'credit' });
      const letters = () =>
        db.emailDelivery.count({ where: { organizationId, kind: 'DECLINE', status: 'RECORDED' } });
      expect(await letters()).toBe(1);

      // Somebody else signs for it.
      const inTenDays = new Date(`${day(new Date(Date.now() + 10 * 86_400_000))}T00:00:00Z`);
      await lease({
        ...{ unitId, tenantId: await tenant('Mia Chen'), signedAt: new Date() },
        ...{ startDate: inTenDays, endDate: new Date(inTenDays.getTime() + 364 * 86_400_000) },
        term: 'FIXED',
      });
      await page.goto('/dashboard');
      await expect(page.getByRole('region', { name: 'Now' })).toContainText(
        '2 applicants to decline',
      );
      await page.getByRole('link', { name: 'Decline: Maple Court 1B' }).click();
      const left = home.locator('section').filter({ hasText: 'Not chosen' });
      await expect(left.getByRole('link')).toHaveText(['Ann Fox', 'Bo Li']);
      await check(page);
      await left.getByRole('button', { name: 'Decline all' }).click();
      const both = page.getByRole('dialog', { name: 'Decline 2 applicants' });
      // Named once, it is there again.
      await expect(both).toContainText('Clearview Screening');
      await check(page);
      const theirs = both.getByRole('region', { name: 'Letter' });
      await expect(theirs).toContainText('The report');
      await both.getByRole('button', { name: 'Bo Li' }).click();
      await expect(theirs).toContainText('Hello Bo Li,');
      await expect(theirs).not.toContainText('The report');
      await both.getByRole('button', { name: 'Decline and email' }).click();
      await expect(page.getByText('Declined, email not sent')).toBeVisible();
      await expect(left).toHaveCount(0);
      expect(await letters()).toBe(3);
      expect(await db.application.count({ where: { organizationId, status: 'DECLINED' } })).toBe(3);
      await page.goto('/dashboard');
      await expect(page.getByRole('region', { name: 'Now' })).not.toContainText('to decline');
    });

    test('many applicants stand side by side', async ({ page }) => {
      const { email, vacant: unitId, organizationId } = await office(db);
      for (const [index, name] of ['Ann Fox', 'Bo Li', 'Cy Diaz', 'Dee Montgomery'].entries())
        await db.application.create({
          data: {
            ...{ organizationId, unitId, applicantName: name, status: 'REVIEW' },
            ...{ applicantEmail: `${index}@example.test`, monthlyIncome: 5000 + index * 700 },
            consents: {
              create: { provider: 'outside', consentVersion: '1', consentedAt: new Date() },
            },
            reports: {
              create: {
                ...{ provider: 'outside', providerReference: `test:${organizationId}:${index}` },
                ...{ status: 'complete', completedAt: new Date() },
                summary: { creditScore: 640 + index * 30, background: 'clear' },
              },
            },
          },
        });
      await signInTo(page, `/leasing?home=${unitId}`, email, PASSWORD);
      const people = beside(page, '1B').getByRole('region', { name: 'Applicants' });
      await expect(people.getByRole('columnheader')).toHaveCount(4);
      await people.getByRole('button', { name: 'Choose: Dee Montgomery' }).click();
      await expect(people.getByRole('button', { name: 'Chosen: Dee Montgomery' })).toBeVisible();
      await check(page);
    });
  });

test.describe('on a tenant’s phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('the offer is answered where it is shown', async ({ page }) => {
    const { ending, organizationId } = await office(db);
    const { tenants } = await db.lease.findUniqueOrThrow({
      where: { id: ending.id },
      include: { tenants: true },
    });
    const email = `kim-${organizationId}@example.test`.toLowerCase();
    const { id: userId } = await db.user.create({
      data: {
        ...{ organizationId, role: 'TENANT', name: 'Kim Lee', email },
        passwordHash: await hashPassword(PASSWORD),
      },
    });
    await db.tenant.update({ where: { id: tenants[0].tenantId }, data: { userId } });
    const until = new Date();
    until.setUTCFullYear(until.getUTCFullYear() + 1);
    const { id } = await db.renewalOffer.create({
      data: {
        ...{ organizationId, leaseId: ending.id, monthlyRent: '1895.00' },
        ...{ endDate: until, sentAt: new Date(), sentById: 'x' },
      },
    });
    await signInTo(page, '/home', email, PASSWORD);
    const offer = page.getByRole('region', { name: 'New lease' });
    await expect(offer).toContainText('$1,895 a month');
    await check(page);
    await offer.getByRole('button', { name: 'See the offer' }).click();
    const terms = page.getByRole('dialog', { name: 'New lease', exact: true });
    await expect(terms).toContainText('$1,850 now');
    await check(page);
    await terms.getByRole('button', { name: 'Decline' }).click();
    const sure = page.getByRole('dialog', { name: 'Decline the new lease?' });
    await expect(sure).toContainText('Your lease ends');
    await check(page);
    await sure.getByRole('button', { name: 'Back' }).click();
    await terms.getByRole('button', { name: 'Agree' }).click();
    await expect(offer.getByRole('status')).toHaveText('Agreed');
    await expect(offer).toContainText('The lease to sign comes next.');
    await expect(offer.getByRole('button')).toHaveCount(0);
    await check(page);
    expect(await db.renewalOffer.findUniqueOrThrow({ where: { id } })).toMatchObject({
      answer: 'AGREED',
      answeredById: userId,
    });
    await page.reload();
    await expect(offer.getByRole('status')).toHaveText(/^Agreed \w+ \d+$/);
  });
});
