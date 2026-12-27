import { expect, test, type Locator, type Page } from '@playwright/test';
import { connect } from '../../src/lib/db/connect';
import { ensureRentCharges } from '../../src/lib/ledger/store';
import { office, PASSWORD } from '../homes/office';
import { fits, seen, signInTo } from '../lease-create/editor';
import { days, inputDate, shortDate } from '../support/sample-lease';

const db = connect();
test.afterAll(() => db.$disconnect());
test.describe.configure({ timeout: 90_000 });

/** Alex Rivera's lease at Maple Court 2A, which runs for some months yet. */
async function rented() {
  const { organizationId, email, paid } = await office(db);
  await ensureRentCharges(organizationId, new Date(), db);
  const read = async () => {
    const { status, noticeGivenAt, moveOutDate, tenants, unit } = await db.lease.findUniqueOrThrow({
      where: { id: paid.id },
      include: { tenants: true, unit: true },
    });
    return { status, noticeGivenAt, moveOutDate, tenantId: tenants[0].tenantId, home: unit.status };
  };
  const rent = () =>
    db.charge.findMany({
      where: { leaseId: paid.id },
      select: { id: true, amount: true, dueDate: true, coversThrough: true },
      orderBy: [{ dueDate: 'asc' }, { id: 'asc' }],
    });
  return { email, id: paid.id, read, rent };
}

const button = (within: Page | Locator, name: string) =>
  within.getByRole('button', { name, exact: true });
/** The dialog that asks, and the button in it with the name of the one that opened it. */
async function answers(page: Page, title: string, name: string) {
  const dialog = page.getByRole('dialog', { name: title });
  await expect(dialog).toBeVisible();
  await seen(page);
  await button(dialog, name).click();
  await expect(dialog).toBeHidden();
}
async function changesDay(page: Page, title: string, day: Date) {
  const dialog = page.getByRole('dialog', { name: title });
  const field = dialog.getByLabel('Date');
  await field.fill('');
  await button(dialog, 'Save').click();
  await expect(dialog.getByText('Enter a valid date.')).toBeVisible();
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  await field.fill(inputDate(day));
  await button(dialog, 'Save').click();
  await expect(page.getByText('Date saved')).toBeVisible();
  await expect(dialog).toBeHidden();
}

for (const [device, width] of [
  ['desktop', 1280],
  ['phone', 390],
] as const) {
  test.describe(`on a ${device}`, () => {
    test.use({ viewport: { width, height: 844 } });
    const left = days.ago(3);
    const later = days.ago(1);

    test('a notice is recorded and removed', async ({ page }) => {
      const { email, id, read } = await rented();
      await signInTo(page, `/leases/${id}?tab=agreement`, email, PASSWORD);
      const card = page.getByRole('region', { name: 'Notice', exact: true });
      await card.getByText('Record notice').click();
      await expect(button(card, 'Remove notice')).toHaveCount(0);
      await card.getByLabel('Notice given').fill(inputDate(left));
      await card.getByLabel('Planned move-out').fill(inputDate(days.last(1)));
      await button(card, 'Save').click();
      await expect(card.getByText('Notice recorded.')).toBeVisible();
      expect(await read()).toMatchObject({ noticeGivenAt: left, moveOutDate: days.last(1) });
      await fits(page);
      await seen(page);

      await button(card, 'Remove notice').click();
      await answers(page, 'Remove this notice?', 'Remove notice');
      await expect(page.getByText('Notice removed')).toBeVisible();
      // The form is closed, and the button that opens it has the focus again.
      await expect(card.getByText('Record notice')).toBeFocused();
      await expect(card.getByLabel('Notice given')).toBeHidden();
      await expect(card).not.toContainText(shortDate(left));
      expect(await read()).toMatchObject({ noticeGivenAt: null, moveOutDate: null });
      await card.getByText('Record notice').click();
      await expect(card.getByLabel('Planned move-out')).toHaveValue('');
      await expect(button(card, 'Remove notice')).toHaveCount(0);
    });

    test('a lease that was terminated gets another last day, and is reopened', async ({ page }) => {
      const { email, id, read, rent } = await rented();
      const before = [await read(), await rent()];
      await signInTo(page, `/leases/${id}?tab=agreement`, email, PASSWORD);
      await button(page, 'Terminate lease').click();
      const dialog = page.getByRole('dialog', { name: 'Terminate this lease?' });
      await dialog.getByLabel('Last day').fill(inputDate(left));
      await button(dialog, 'Terminate lease').click();
      const card = page.getByRole('region', { name: 'Move-out', exact: true });
      await expect(card).toContainText(shortDate(left));
      expect(await read()).toMatchObject({ status: 'TERMINATED', home: 'VACANT' });

      await button(card, 'Edit last day').click();
      await seen(page);
      await changesDay(page, 'Last day', later);
      await expect(card).toContainText(shortDate(later));
      expect((await read()).moveOutDate).toEqual(later);
      await fits(page);
      await seen(page);

      await button(page, 'Reopen lease').click();
      await answers(page, 'Reopen this lease?', 'Reopen lease');
      await expect(page.getByText('Lease reopened')).toBeVisible();
      await expect(button(page, 'Terminate lease')).toBeVisible();
      await expect(card).toHaveCount(0);
      expect([await read(), await rent()]).toEqual(before);

      // Its history says all of it.
      await page
        .getByRole('navigation', { name: 'Lease sections' })
        .getByRole('link', { name: 'Activity' })
        .click();
      for (const note of [
        `Lease terminated, last day ${shortDate(left)}`,
        `Last day moved from ${shortDate(left)} to ${shortDate(later)}`,
        'Lease reopened',
      ])
        await expect(page.getByText(note)).toBeVisible();
    });

    test("a move-out is undone on the tenant's page", async ({ page }) => {
      const { email, read, rent } = await rented();
      const before = [await read(), await rent()];
      await signInTo(page, `/tenants/${(await read()).tenantId}`, email, PASSWORD);
      await button(page, 'Record move-out').click();
      const dialog = page.getByRole('dialog');
      await dialog.getByLabel('Moved out').fill(inputDate(left));
      await button(dialog, 'Record move-out').click();
      const card = page.locator('#move-dates');
      await expect(card).toContainText(`Moved out ${shortDate(left)}`);
      await button(card, 'Edit date').click();
      await changesDay(page, 'Move-out date', later);
      await expect(card).toContainText(`Moved out ${shortDate(later)}`);
      await fits(page);
      await seen(page);

      await button(card, 'Undo move-out').click();
      await answers(page, 'Undo this move-out?', 'Undo move-out');
      await expect(page.getByText('Move-out undone')).toBeVisible();
      await expect(button(page, 'Record move-out')).toBeVisible();
      await expect(card).not.toContainText(shortDate(later));
      expect([await read(), await rent()]).toEqual(before);
    });
  });
}
