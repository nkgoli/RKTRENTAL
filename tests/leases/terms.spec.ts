import { randomUUID } from 'node:crypto';
import {
  expect,
  test,
  type Browser,
  type Locator,
  type Page,
  type ViewportSize,
} from '@playwright/test';
import { hashPassword } from '../../src/lib/auth/password';
import { connect } from '../../src/lib/db/connect';
import { ensureRentCharges } from '../../src/lib/ledger/store';
import { office, PASSWORD } from '../homes/office';
import { fits, seen, signInTo } from '../lease-create/editor';
import { days, inputDate, shortDate } from '../support/sample-lease';

/** What a lease says is changed while it runs: rent for later, rent that was charged, and signatures. */

const db = connect();
test.afterAll(() => db.$disconnect());
test.describe.configure({ timeout: 90_000 });

/** Alex Rivera's lease at Maple Court 2A: $1,850, due on the 1st, and paid for all five months. */
async function rented() {
  const { organizationId, propertyId, email, paid } = await office(db);
  await ensureRentCharges(organizationId, new Date(), db);
  const { id, tenantId } = paid;
  const user = async (role: 'TENANT' | 'OWNER', name: string) =>
    db.user.create({
      data: {
        ...{ organizationId, role, name, passwordHash: await hashPassword(PASSWORD) },
        email: `${name.split(' ')[0].toLowerCase()}-${randomUUID()}@example.test`,
      },
    });
  const account = await user('TENANT', 'Alex Rivera');
  await db.tenant.update({
    where: { id: tenantId },
    data: { userId: account.id, email: account.email },
  });
  const read = () => db.lease.findUniqueOrThrow({ where: { id } });
  /** Both sides sign it in the app, as it says now. */
  const signs = async () => {
    const lease = await read();
    const owner = await user('OWNER', 'Olive Owner');
    await db.property.update({ where: { id: propertyId }, data: { ownerId: owner.id } });
    const parties = [account, owner].map(({ id: userId, role, name, email: address }) => ({
      ...{ role, tenantId: role === 'TENANT' ? tenantId : null, userId },
      ...{ expectedName: name, expectedEmail: address },
    }));
    const snapshot = {
      ...{ startDate: lease.startDate.toISOString(), endDate: lease.endDate.toISOString() },
      ...{ monthlyRent: '1850', rentDueDay: 1, deposit: '0', petDeposit: '0' },
      ...{ lateFee: '75', graceDays: 5, occupants: null, parties },
    };
    const agreement = await db.leaseAgreement.create({
      data: {
        ...{ organizationId, leaseId: id, version: 1, snapshotHash: 'a'.repeat(64) },
        ...{ snapshot, parties: { create: parties } },
      },
    });
    const signedAt = days.before(lease.startDate, 7);
    for (const { userId, expectedName: fullName, expectedEmail } of parties)
      await db.leaseAgreementParty.updateMany({
        where: { agreementId: agreement.id, userId },
        data: {
          ...{ signedAt, fullName, email: expectedEmail, phone: '(512) 555-0142' },
          ...{ consent: true, consentVersion: '1', authenticatedSubjectId: userId },
          ...{ authenticatedEmail: expectedEmail, authenticationVersion: 1, sessionIssuedAt: 1 },
        },
      });
    await db.leaseAgreement.update({ where: { id: agreement.id }, data: { signedAt } });
  };
  /** What they see on their own page, in a browser of their own. */
  const signsIn = async (browser: Browser, viewport: ViewportSize) => {
    const portal = await (await browser.newContext({ viewport })).newPage();
    await signInTo(portal, '/lease', account.email, PASSWORD);
    return portal;
  };
  return { id, email, read, signs, signsIn };
}

const button = (within: Page | Locator, name: string) =>
  within.getByRole('button', { name, exact: true });
const card = (page: Page) => page.getByRole('region', { name: 'Terms', exact: true });
const tab = (page: Page, name: string) =>
  page.getByRole('navigation', { name: 'Lease sections' }).getByRole('link', { name }).click();
async function edits(page: Page) {
  await button(card(page), 'Edit terms').click();
  const dialog = page.getByRole('dialog', { name: 'Edit terms' });
  const saves = async (name = 'Save') => {
    await button(dialog, name).click();
    await expect(page.getByText('Terms saved')).toBeVisible();
    await expect(dialog).toBeHidden();
    await expect(button(card(page), 'Edit terms')).toBeFocused();
  };
  return { dialog, saves };
}

for (const [device, width] of [
  ['desktop', 1280],
  ['phone', 390],
] as const)
  test.describe(`on a ${device}`, () => {
    const viewport = { width, height: 844 };
    test.use({ viewport });
    const looksRight = async (page: Page) => {
      await fits(page);
      await seen(page);
    };

    test('another rent is planned, told and taken back', async ({ page, browser }) => {
      const { id, email, read, signsIn } = await rented();
      await signInTo(page, `/leases/${id}?tab=agreement`, email, PASSWORD);
      const { dialog, saves } = await edits(page);
      const from = dialog.getByLabel('Counts from');
      await expect(from).toHaveCount(0);
      await dialog.getByLabel('Each month').fill('$1,950');
      // The next month is meant, unless somebody says otherwise.
      await expect(from).toHaveValue(inputDate(days.first(1)));
      await looksRight(page);
      await saves();
      const says = `From ${shortDate(days.first(1))}: $1,950`;
      await expect(card(page)).toContainText('$1,850 on the 1st');
      await expect(card(page)).toContainText(says);
      expect(Number((await read()).monthlyRent)).toBe(1850);
      await looksRight(page);
      await tab(page, 'Payments');
      await expect(page.getByTestId('balance')).toHaveText('$0.00');
      await expect(page.getByText(says)).toBeVisible();
      await tab(page, 'Overview');
      await expect(page.getByText(/Due on the 1st · \$1,950 from /)).toBeVisible();
      await looksRight(page);

      const portal = await signsIn(browser, viewport);
      await expect(portal.getByText('$1,850 a month')).toBeVisible();
      await expect(portal.getByText(says)).toBeVisible();
      await looksRight(portal);

      await tab(page, 'Agreement');
      await button(card(page), `Remove: ${says}`).click();
      const asks = page.getByRole('dialog', { name: 'Remove this change?' });
      await expect(asks).toContainText(says);
      await seen(page);
      await button(asks, 'Remove').click();
      await expect(page.getByText('Change removed')).toBeVisible();
      await expect(card(page)).not.toContainText(says);
      await portal.reload();
      await expect(portal.getByText('$1,850 a month')).toBeVisible();
      await expect(portal.getByText(says)).toHaveCount(0);
      await portal.context().close();
      await tab(page, 'Activity');
      const when = shortDate(days.first(1));
      for (const note of [
        `Rent $1,850 → $1,950 from ${when}`,
        `Rent of $1,950 from ${when} taken back`,
      ])
        await expect(page.getByRole('listitem').filter({ hasText: note })).toContainText(
          'Morgan Manager',
        );
    });

    test('what is owed is said before it changes, and nothing changes until then', async ({
      page,
    }) => {
      const { id, email, read } = await rented();
      await signInTo(page, `/leases/${id}?tab=agreement`, email, PASSWORD);
      const { dialog, saves } = await edits(page);
      const owed = dialog.getByText(/^Owed today/);
      await dialog.getByLabel('Each month').fill('1900');
      await dialog.getByLabel('Counts from').selectOption({ label: 'The start' });
      await button(dialog, 'Save').click();
      await expect(owed).toHaveText('Owed today: $0 → $250');
      await looksRight(page);
      // Only this month's: that is another question.
      await dialog.getByLabel('Counts from').selectOption(inputDate(days.first(0)));
      await expect(owed).toHaveCount(0);
      await button(dialog, 'Save').click();
      await expect(owed).toHaveText('Owed today: $0 → $50');
      expect(Number((await read()).monthlyRent)).toBe(1850);
      await saves('Confirm');
      expect(Number((await read()).monthlyRent)).toBe(1900);
      await expect(card(page)).toContainText('$1,900 on the 1st');
      await tab(page, 'Payments');
      await expect(page.getByTestId('balance')).toHaveText('$50.00');
    });

    test('what both sides agreed on later stands beside what they signed', async ({
      page,
      browser,
    }) => {
      const { id, email, read, signs, signsIn } = await rented();
      await signs();
      await signInTo(page, `/leases/${id}?tab=agreement`, email, PASSWORD);
      const { dialog, saves } = await edits(page);
      const signatures = dialog.getByRole('radiogroup', { name: 'Signatures' });
      await expect(signatures).toHaveCount(0);
      await dialog.getByLabel('Late fee').fill('50');
      await dialog.getByLabel('Other occupants').fill('Casey Rivera');
      await button(dialog, 'Save').click();
      await expect(signatures.getByText('Choose one.')).toBeVisible();
      await expect(signatures).toBeFocused();
      await looksRight(page);
      await signatures.getByText('Agreed in writing').click();
      await saves();
      await expect(card(page)).toContainText('When signed: $75 after 5 days');
      await expect(card(page)).toContainText('Casey RiveraWhen signed: none');
      expect(await read()).toMatchObject({ eSignStatus: 'SIGNED', occupants: 'Casey Rivera' });
      await looksRight(page);
      const portal = await signsIn(browser, viewport);
      await expect(portal.getByText('When signed: $75 after 5 days')).toBeVisible();
      await looksRight(portal);
      await portal.context().close();

      // Nobody wrote anything down this time, so they sign again.
      const again = await edits(page);
      await again.dialog.getByLabel('Late after').selectOption({ label: '3 days' });
      await again.dialog.getByText('Sign again').click();
      await again.saves();
      expect((await read()).eSignStatus).toBe('NOT_SENT');
      await expect(page.getByRole('region', { name: 'Signatures' })).toContainText('Not sent');
      await expect(card(page)).not.toContainText('When signed');
    });
  });
