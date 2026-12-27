import { expect, test, type Locator, type Page } from '@playwright/test';
import { connect } from '../../src/lib/db/connect';
import { PASSWORD } from '../homes/office';
import { fits, openLease, ready, saved, seen, signInTo, terms } from '../lease-create/editor';
import { days, inputDate, longDate } from '../support/sample-lease';
import { rented } from './rented';

/** A lease that was entered for the wrong home goes to the right one, with everything it has. */

const db = connect();
test.afterAll(() => db.$disconnect());
test.describe.configure({ timeout: 120_000 });

const button = (within: Page | Locator, name: string) =>
  within.getByRole('button', { name, exact: true });
const card = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const tab = (page: Page, name: string) =>
  page.getByRole('navigation', { name: 'Lease sections' }).getByRole('link', { name }).click();
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Change home' });
/** Chooses one of the homes, by what the list says about it. */
async function pick(page: Page, home: string) {
  await expect(dialog(page).getByRole('option', { name: home, exact: true })).toBeAttached();
  await dialog(page).getByLabel('Home').selectOption({ label: home });
}
const homeOf = async (id: string) =>
  (await db.lease.findUniqueOrThrow({ where: { id }, include: { unit: true } })).unit.number;
const statuses = async (organizationId: string) => {
  const units = await db.unit.findMany({ where: { organizationId }, orderBy: { number: 'asc' } });
  return units.map(({ number, status }) => `${number} ${status}`);
};
/** Another building of the same landlord, with one home that nobody has rented yet. */
const oakRow = async (organizationId: string) =>
  db.property.create({
    data: {
      ...{ organizationId, name: 'Oak Row', type: 'MULTI_UNIT', street: '9 Oak Row' },
      ...{ city: 'Austin', state: 'TX', postalCode: '78702' },
      units: { create: { number: '7', status: 'VACANT', listedRent: '1450.00' } },
    },
  });

for (const [kind, width] of [
  ['desktop', 1280],
  ['phone', 390],
] as const)
  test.describe(`on a ${kind}`, () => {
    const viewport = { width, height: 844 };
    test.use({ viewport });
    const looksRight = async (page: Page) => {
      await fits(page);
      await seen(page);
    };

    test('a signed lease goes to the home it was meant for', async ({ page, browser }) => {
      const { id, organizationId, email, read, signs, signsIn } = await rented(db);
      await signs();
      await signInTo(page, `/leases/${id}`, email, PASSWORD);
      await expect(card(page, 'Unit')).toContainText('Maple Court · Unit 2A');
      const change = button(card(page, 'Unit'), 'Change home');
      await change.click();
      await expect(dialog(page).getByLabel('Home')).toBeFocused();
      await pick(page, 'Maple Court 1B · Vacant');
      await button(dialog(page), 'Save').click();
      const signatures = dialog(page).getByRole('radiogroup', { name: 'Signatures' });
      await expect(signatures.getByText('Choose one.')).toBeVisible();
      await looksRight(page);
      expect(await homeOf(id)).toBe('2A');
      await signatures.getByText('Agreed in writing').click();
      await button(dialog(page), 'Save').click();
      await expect(page.getByText('Moved to Maple Court 1B', { exact: true })).toBeVisible();
      await expect(dialog(page)).toHaveCount(0);
      await expect(change).toBeFocused();
      await expect(card(page, 'Unit')).toContainText('Maple Court · Unit 1B');
      await expect(card(page, 'Unit')).toContainText('When signed: Maple Court 2A');
      await looksRight(page);
      expect([await homeOf(id), (await read()).eSignStatus]).toEqual(['1B', 'SIGNED']);
      expect(await statuses(organizationId)).toEqual([
        ...['1A OCCUPIED', '1B OCCUPIED', '2A VACANT', '2B OCCUPIED'],
      ]);
      await tab(page, 'Agreement');
      const row = card(page, 'Terms').getByText('When signed: Maple Court 2A');
      await expect(row).toBeVisible();
      await looksRight(page);
      await tab(page, 'Activity');
      const note = 'Moved from Maple Court 2A to Maple Court 1B · Signatures kept';
      await expect(
        page.getByRole('listitem').filter({ has: page.getByText(note, { exact: true }) }),
      ).toContainText('Morgan Manager');

      // Whoever rents it has nothing to do about it, and still owes nothing.
      const portal = await signsIn(browser, viewport);
      await expect(card(portal, 'Maple Court 1B')).toContainText('When signed: Maple Court 2A');
      await looksRight(portal);
      await portal.goto('/home');
      await expect(portal.getByText('Maple Court 1B').first()).toBeVisible();
      await expect(portal.getByText('Maple Court 2A')).toHaveCount(0);
      await portal.context().close();
    });

    test('two leases that were mixed up trade places', async ({ page }) => {
      const { id, organizationId, email, late, paid } = await rented(db);
      await signInTo(page, `/leases/${id}`, email, PASSWORD);
      const change = button(card(page, 'Unit'), 'Change home');
      await change.click();
      await pick(page, 'Maple Court 2B · Dana Das');
      await expect(dialog(page).getByRole('status')).toHaveText(
        'Dana Das moves to Maple Court 2A.',
      );
      await looksRight(page);
      await button(dialog(page), 'Swap').click();
      await expect(page.getByText('Moved to Maple Court 2B', { exact: true })).toBeVisible();
      await expect(card(page, 'Unit')).toContainText('Maple Court · Unit 2B');
      expect([await homeOf(paid.id), await homeOf(late.id)]).toEqual(['2B', '2A']);
      expect(await statuses(organizationId)).toEqual([
        ...['1A OCCUPIED', '1B VACANT', '2A OCCUPIED', '2B OCCUPIED'],
      ]);
      // Each of them owes what they owed before.
      await page.goto(`/leases/${late.id}`);
      await expect(card(page, 'Unit')).toContainText('Maple Court · Unit 2A');
      await expect(page.getByText(/past the 5-day grace period/).first()).toBeVisible();
      await page.goto('/leasing');
      await looksRight(page);
    });

    test('what somebody else owes because of it is said first', async ({ page }) => {
      const { id, organizationId, unitId, email, tenant, lease } = await rented(db);
      // Sam rented from month to month until this lease took the home over.
      const before = await lease({
        ...{ unitId, tenantId: await tenant('Sam Reed'), term: 'MONTHLY', monthlyRent: '1400.00' },
        ...{ startDate: days.first(-6), endDate: days.last(-6), chargedFrom: days.first(-4) },
      });
      await signInTo(page, `/leases/${id}`, email, PASSWORD);
      await button(card(page, 'Unit'), 'Change home').click();
      await pick(page, 'Maple Court 1B · Vacant');
      await button(dialog(page), 'Save').click();
      // From the fourth month before this one to this one.
      const question = dialog(page).getByText('Owed today by Sam Reed: $0 → $7,000');
      await expect(question).toBeVisible();
      await looksRight(page);
      expect(await homeOf(id)).toBe('2A');
      await button(dialog(page), 'Confirm').click();
      await expect(page.getByText('Moved to Maple Court 1B', { exact: true })).toBeVisible();
      expect(await statuses(organizationId)).toEqual([
        ...['1A OCCUPIED', '1B OCCUPIED', '2A OCCUPIED', '2B OCCUPIED'],
      ]);
      const events = await db.leaseEvent.findMany({ where: { leaseId: before.id } });
      expect(events.map(({ message }) => message)).toEqual([
        'Alex Rivera’s lease moved from Maple Court 2A to Maple Court 1B',
      ]);
    });

    test('a draft that was begun for the wrong home', async ({ page }) => {
      const { organizationId, vacant, email } = await rented(db);
      await oakRow(organizationId);
      const more = page.getByLabel('More', { exact: true });
      const changes = async () => {
        await more.click();
        await button(page, 'Change home').click();
      };
      await signInTo(page, '/leasing', email, PASSWORD);
      await openLease(page, `unit=${vacant}&fresh=1`);
      await expect(page.getByRole('heading', { name: 'Maple Court 1B' })).toBeVisible();
      // Nothing was entered yet: another home is chosen like the first one was.
      await changes();
      await expect(page.getByRole('heading', { name: 'Which home?' })).toBeVisible();
      await page
        .getByRole('list', { name: 'Homes', exact: true })
        .getByRole('link', { name: 'Oak Row 7' })
        .click();
      await ready(page);
      await expect(page.getByRole('heading', { name: 'Oak Row 7' })).toBeVisible();
      expect(await db.lease.count({ where: { organizationId, status: 'DRAFT' } })).toBe(0);

      const starts = days.first(2);
      await terms(page).getByLabel('Starts').fill(inputDate(starts));
      await saved(page);
      await changes();
      await pick(page, 'Maple Court 1B · Vacant');
      await expect(dialog(page).getByLabel('Change rent and deposit to $1,900')).toBeChecked();
      await looksRight(page);
      await button(dialog(page), 'Save').click();
      await expect(page.getByRole('heading', { name: 'Maple Court 1B' })).toBeVisible();
      await ready(page);
      await expect(terms(page).getByLabel('Each month')).toHaveValue('$1,900');
      await expect(terms(page).getByLabel('Deposit', { exact: true })).toHaveValue('$1,900');
      await expect(terms(page).getByLabel('Starts')).toHaveValue(inputDate(starts));
      if (kind === 'phone') await button(page, 'Lease').click();
      const paper = page.getByRole('region', { name: 'Create lease' });
      await expect(paper).toContainText('1 Maple St, Unit 1B, Austin, TX 78701');
      await expect(paper).toContainText(longDate(starts));
      await looksRight(page);
      const drafts = await db.lease.findMany({ where: { organizationId, status: 'DRAFT' } });
      expect(drafts.map(({ unitId, monthlyRent }) => [unitId, Number(monthlyRent)])).toEqual([
        [vacant, 1900],
      ]);

      // From its own page it goes as well.
      await page.goto(`/leases/${drafts[0].id}`);
      await button(card(page, 'Unit'), 'Change home').click();
      await pick(page, 'Oak Row 7 · Vacant');
      await looksRight(page);
      await button(dialog(page), 'Save').click();
      await expect(page.getByText('Moved to Oak Row 7', { exact: true })).toBeVisible();
      await expect(card(page, 'Unit')).toContainText('9 Oak Row, Austin TX 78702');
      await expect(page.getByText('$1,450').first()).toBeVisible();
    });
  });
