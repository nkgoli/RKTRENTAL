import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import sharp from 'sharp';
import { hashPassword } from '../../src/lib/auth/password';
import { connect } from '../../src/lib/db/connect';
import { office, PASSWORD } from '../homes/office';
import { fits, seen, signInTo } from '../lease-create/editor';

/** Somebody moves in and out again. The landlord is at a computer, the tenant has a phone. */
const db = connect();
test.afterAll(() => db.$disconnect());
test.use({ viewport: { width: 1440, height: 900 } });

const DAY = 86_400_000;
const inDays = (days: number) =>
  new Date(Date.parse(new Date().toISOString().slice(0, 10)) + days * DAY);

/** Has just moved in, and has a login. */
async function movedIn(organizationId: string, unitId: string, name: string) {
  const email = `${name.split(' ')[0].toLowerCase()}-${randomUUID()}@example.test`;
  const { id: userId } = await db.user.create({
    data: {
      ...{ organizationId, name, email, role: 'TENANT' },
      passwordHash: await hashPassword(PASSWORD),
    },
  });
  const { id: tenantId } = await db.tenant.create({
    data: { organizationId, name, email, userId },
  });
  const { id: leaseId } = await db.lease.create({
    data: {
      ...{ organizationId, unitId, startDate: inDays(-1), endDate: inDays(364) },
      ...{ monthlyRent: '1900.00', deposit: '1900.00', status: 'ACTIVE' },
    },
  });
  await db.leaseTenant.create({ data: { organizationId, leaseId, tenantId, isPrimary: true } });
  await db.unit.update({ where: { id: unitId }, data: { status: 'OCCUPIED', bedrooms: 1 } });
  return { leaseId, email };
}
const photo = async (name: string, background: string, [width, height] = [2400, 1600]) => ({
  name,
  mimeType: 'image/jpeg',
  buffer: await sharp({ create: { width, height, channels: 3, background } })
    .jpeg()
    .toBuffer(),
});
const room = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
/** The photos of a room as somebody moved in, also behind the one that fills the screen. */
const shot = (page: Page, name: string) => page.locator(`a[aria-label^="${name}, move-in, photo"]`);
/** What can be done about a room other than adding to it. */
async function more(page: Page, name: string, what: string) {
  await page.getByLabel(`More for ${name}`).click();
  await room(page, name).getByRole('button', { name: what }).click();
}
async function note(page: Page, about: string, words: string) {
  await page.getByRole('button', { name: `Add a note about ${about}` }).click();
  await page.getByRole('textbox', { name: 'Note' }).fill(words);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(room(page, about).getByText(words)).toBeVisible();
}
const confirmation = (page: Page) => page.getByRole('region', { name: 'Confirmation' });
const confirm = (page: Page) =>
  confirmation(page).getByRole('button', { name: 'Confirm', exact: true });
/** Presses an entry of the menu of a note. */
async function about(page: Page, words: string, what: string) {
  await page.getByRole('button', { name: `More for “${words}”` }).click();
  await page.getByRole('button', { name: what, exact: true }).click();
}
const dialog = (page: Page, name: string) => page.getByRole('dialog', { name, exact: true });
/** Fills in what a dialog asks for, and waits until the page has said that it is done. */
async function save(page: Page, title: string, fill: () => Promise<unknown>, says: string) {
  await expect(dialog(page, title)).toBeVisible();
  await fill();
  await dialog(page, title)
    .getByRole('button', { name: /^(Save|Move)$/ })
    .click();
  await expect(dialog(page, title)).toBeHidden();
  await told(page, says);
}
/** A message at the edge of the page would lie over what is pressed next. */
async function told(page: Page, words: string) {
  const toast = page.getByRole('status').filter({ hasText: words });
  await toast.getByRole('button', { name: 'Dismiss' }).click();
  await expect(toast).toHaveCount(0);
}
/** Nothing is left with which it could be changed. */
async function closed(page: Page) {
  const change = /^(Add (a note|room|date)|Edit|Confirm)/;
  await expect(page.getByRole('button', { name: change })).toHaveCount(0);
  await expect(page.getByLabel(/^(Add photos|More for)/)).toHaveCount(0);
}
/** As a person sees it, and as an accessibility check does. */
async function check(page: Page) {
  await seen(page);
  await fits(page);
}
const emails = (organizationId: string) =>
  expect.poll(async () =>
    (
      await db.emailDelivery.findMany({
        where: { organizationId, kind: 'CONDITION' },
        orderBy: { sentAt: 'asc' },
      })
    ).map(({ recipient, subject }) => [recipient.split('-')[0], subject]),
  );

test('both sides walk through a home as somebody moves in and out', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const { organizationId, vacant, email } = await office(db);
  const { leaseId, email: mia } = await movedIn(organizationId, vacant, 'Mia Chen');
  await signInTo(page, `/properties?home=${vacant}`, email, PASSWORD);

  // The rooms of such a home are there already.
  const panel = page.getByRole('complementary', { name: 'Maple Court 1B' });
  await panel.getByRole('link', { name: 'Move-in', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Maple Court 1B · Move-in');
  await expect(page.getByRole('heading', { level: 2 })).toHaveText([
    'Entry',
    'Living room',
    'Kitchen',
    'Bedroom',
    'Bathroom',
    'Keys and meters',
  ]);
  await expect(confirm(page)).toBeDisabled();

  await page
    .getByLabel('Add photos of Kitchen')
    .setInputFiles([await photo('1.jpg', '#88aadd'), await photo('2.jpg', '#aadd88')]);
  await expect(page.getByRole('link', { name: 'Kitchen, move-in, photo 2' })).toBeVisible();
  await note(page, 'Kitchen', 'Small chip in the counter');
  await more(page, 'Living room', 'Remove');
  await expect(room(page, 'Living room')).toHaveCount(0);
  await more(page, 'Entry', 'Rename');
  await page.getByRole('textbox', { name: 'Name' }).fill('Hall');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(room(page, 'Hall')).toBeVisible();
  await page.getByRole('button', { name: 'Add room' }).click();
  await page.getByRole('textbox', { name: 'Name' }).fill('Balcony');
  await page.getByRole('textbox', { name: 'Name' }).press('Enter');
  await expect(room(page, 'Balcony')).toBeVisible();
  await confirm(page).click();
  await expect(page.getByText('Move-in confirmed')).toBeVisible();
  await expect(confirmation(page).getByText('Morgan Manager')).toBeVisible();
  await check(page);
  await emails(organizationId).toEqual([['mia', 'Move-in condition of Maple Court 1B']]);

  // The tenant looks at it, and has something to add. That is new to the landlord.
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const theirs = await phone.newPage();
  await signInTo(theirs, '/home', mia, PASSWORD);
  const card = theirs.locator('section').filter({ hasText: 'Move-in condition' });
  await expect(card.getByText('Waiting for you')).toBeVisible();
  await check(theirs);
  await card.getByRole('link', { name: 'Review' }).click();
  await expect(room(theirs, 'Kitchen').getByText('Small chip in the counter')).toBeVisible();
  // What somebody else wrote is not theirs to change.
  await expect(theirs.getByRole('button', { name: /^More for “/ })).toHaveCount(0);
  await note(theirs, 'Bathroom', 'Loose tile behind the door');
  await expect(confirmation(theirs).getByText('Morgan Manager')).toHaveCount(0);
  await theirs
    .getByLabel('Add photos of Bathroom')
    .setInputFiles([
      await photo('tile.jpg', '#ddaa88'),
      await photo('thumb.jpg', '#222222', [900, 1200]),
    ]);
  await theirs.getByRole('link', { name: 'Bathroom, move-in, photo 2' }).click();
  const viewer = theirs.getByRole('dialog', { name: 'Photos' });
  await expect(viewer.getByText('4 / 4')).toBeVisible();
  await expect(viewer.getByText(/^Bathroom, move-in/)).toBeVisible();
  await check(theirs);
  await viewer.getByRole('button', { name: 'Remove photo' }).click();
  await theirs
    .getByRole('dialog', { name: 'Remove this photo?' })
    .getByRole('button', { name: 'Remove', exact: true })
    .click();
  // The others are still there to look at.
  await expect(viewer.getByText('3 / 3')).toBeVisible();
  await theirs.keyboard.press('Escape');
  await expect(viewer).toBeHidden();
  await expect(room(theirs, 'Bathroom').getByRole('link')).toHaveCount(1);
  await confirm(theirs).click();
  await expect(theirs.getByText('Move-in confirmed')).toBeVisible();
  await check(theirs);
  await theirs.goto('/home');
  await expect(card.getByText('Waiting for your landlord')).toBeVisible();

  // It waits on Today, and the last one to confirm is asked once more.
  await page.goto('/dashboard');
  const task = page.getByRole('listitem').filter({ hasText: 'Condition to confirm' });
  await task.getByRole('link', { name: /^Review/ }).click();
  await expect(room(page, 'Bathroom').getByText('Loose tile behind the door')).toBeVisible();
  await confirm(page).click();
  const question = page.getByRole('dialog', { name: 'Confirm the move-in condition?' });
  await expect(question.getByText('3 photos, 2 notes')).toBeVisible();
  await check(page);
  await question.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(question).toBeHidden();
  await expect(confirmation(page).getByText('Mia Chen')).toBeVisible();
  await closed(page);
  await check(page);
  await emails(organizationId).toEqual([
    ['mia', 'Move-in condition of Maple Court 1B'],
    ['morgan', 'Move-in condition of Maple Court 1B'],
    ['mia', 'Move-in condition of Maple Court 1B'],
  ]);

  // The same file for both of them.
  await theirs.goto(`/condition?lease=${leaseId}`);
  await expect(room(theirs, 'Kitchen')).toBeVisible();
  await closed(theirs);
  for (const either of [page, theirs]) {
    const file = confirmation(either).getByRole('link', { name: 'PDF' });
    const answer = await either.request.get((await file.getAttribute('href'))!);
    expect([answer.status(), answer.headers()['content-type']]).toEqual([200, 'application/pdf']);
    expect((await answer.body()).subarray(0, 5).toString()).toBe('%PDF-');
  }

  // They leave in a few days. How it was stands beside how it is.
  await db.lease.update({ where: { id: leaseId }, data: { moveOutDate: inDays(5) } });
  await theirs.goto('/home');
  const leaving = theirs.locator('section').filter({ hasText: 'Move-out condition' });
  await expect(leaving.getByText('Not started')).toBeVisible();
  await leaving.getByRole('link', { name: 'Add photos' }).click();
  await expect(room(theirs, 'Hall')).toBeVisible();
  await expect(room(theirs, 'Kitchen').getByRole('heading', { level: 3 })).toHaveText([
    'Move-in',
    'Move-out',
  ]);
  await expect(room(theirs, 'Kitchen').getByText('Nothing added')).toBeVisible();
  await theirs
    .getByLabel('Add photos of Kitchen')
    .setInputFiles(await photo('after.jpg', '#99bbee'));
  await expect(theirs.getByRole('link', { name: 'Kitchen, move-out, photo 1' })).toBeVisible();
  await check(theirs);
  await page.goto(`/leases/${leaseId}`);
  const reports = page.getByRole('region', { name: 'Condition' });
  await expect(reports.getByRole('term')).toHaveText(['Move-in', 'Move-out']);
  await expect(reports.getByRole('link')).toHaveText(['Confirmed', '1 photo']);
  await reports.getByRole('link', { name: '1 photo' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Maple Court 1B · Move-out');
  await expect(page.getByRole('link', { name: /^Kitchen, move-(in|out), photo/ })).toHaveCount(3);
  await check(page);
  await phone.close();
});

test('the landlord puts a report right, and writes down who signed it on paper', async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const { organizationId, vacant, email } = await office(db);
  const { leaseId, email: mia } = await movedIn(organizationId, vacant, 'Mia Chen');
  const path = `/leases/${leaseId}/condition?at=move-in`;
  await signInTo(page, path, email, PASSWORD);
  await page
    .getByLabel('Add photos of Kitchen')
    .setInputFiles([await photo('1.jpg', '#88aadd'), await photo('2.jpg', '#aadd88')]);
  await expect(page.getByRole('link', { name: 'Kitchen, move-in, photo 2' })).toBeVisible();
  await note(page, 'Kitchen', 'Lose tile behind the door');

  // They got the keys a day later than the lease has it.
  const today = inDays(0).toISOString().slice(0, 10);
  await page.getByRole('button', { name: 'Edit: Move-in' }).click();
  await save(
    page,
    'Move-in date',
    () => dialog(page, 'Move-in date').getByLabel('Date').fill(today),
    'Move-in date saved',
  );
  await expect(page.locator('time').first()).toHaveAttribute('datetime', today);

  // The note has a mistake in it, and is about another room.
  await about(page, 'Lose tile behind the door', 'Edit');
  await check(page);
  await save(
    page,
    'Edit note',
    () => page.getByRole('textbox', { name: 'Note' }).fill('Loose tile behind the door'),
    'Note saved',
  );
  await expect(room(page, 'Kitchen').getByText(/Edited/)).toBeVisible();
  await about(page, 'Loose tile behind the door', 'Move');
  const into = (name: string) => () =>
    page.getByRole('combobox', { name: 'Room' }).selectOption({ label: name });
  await save(page, 'Move note', into('Bathroom'), 'Moved to Bathroom');
  await expect(room(page, 'Bathroom').getByText('Loose tile behind the door')).toBeVisible();
  await expect(room(page, 'Kitchen').getByRole('button', { name: /^More for “/ })).toHaveCount(0);

  // Rooms stand in the order in which somebody walks through them.
  await more(page, 'Bedroom', 'Move down');
  await expect(page.getByRole('heading', { level: 2 })).toHaveText([
    ...['Entry', 'Living room', 'Kitchen', 'Bathroom', 'Bedroom', 'Keys and meters'],
  ]);
  await expect(page.getByLabel('More for Bedroom')).toBeFocused();

  // One photo after the other goes where it belongs, without leaving the full screen.
  await page.getByRole('link', { name: 'Kitchen, move-in, photo 1' }).click();
  const viewer = dialog(page, 'Photos');
  await expect(viewer.getByText('1 / 2')).toBeVisible();
  for (const where of ['Entry', 'Living room']) {
    await viewer.getByRole('button', { name: 'Move', exact: true }).click();
    await check(page);
    await into(where)();
    await dialog(page, 'Move photo').getByRole('button', { name: 'Move', exact: true }).click();
    await expect(dialog(page, 'Move photo')).toBeHidden();
    await expect(shot(page, where)).toHaveCount(1);
  }
  await expect(viewer.getByText(/^Living room, move-in/)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(viewer).toBeHidden();

  // The tenant has signed the printed one. The app says so, and who wrote it down.
  await confirmation(page).getByRole('button', { name: 'Signed on paper' }).click();
  await check(page);
  await dialog(page, 'Signed on paper').getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('link', { name: 'Upload it' })).toHaveAttribute(
    'href',
    `/leases/${leaseId}?tab=documents`,
  );
  await told(page, 'Signature recorded');
  const paper = confirmation(page).getByText('Recorded by Morgan Manager');
  await expect(paper).toBeVisible();
  await emails(organizationId).toEqual([['mia', 'Move-in condition of Maple Court 1B']]);
  await confirm(page).click();
  await told(page, 'Move-in confirmed');
  await closed(page);
  await check(page);
  await page.goto(`/leases/${leaseId}`);
  await expect(page.getByRole('region', { name: 'Condition' }).getByRole('link')).toHaveText([
    'Confirmed',
    /./,
  ]);

  // The tenant is not bound by that, and has something to add.
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const theirs = await phone.newPage();
  await signInTo(theirs, `/condition?lease=${leaseId}`, mia, PASSWORD);
  await expect(confirmation(theirs).getByText('Recorded by Morgan Manager')).toBeVisible();
  await expect(confirmation(theirs).getByRole('button')).toHaveText(['Confirm']);
  await check(theirs);
  await note(theirs, 'Kitchen', 'Drawer sticks');
  await expect(confirmation(theirs).getByText('Not confirmed')).toHaveCount(2);

  // On a phone the landlord finds everything as well.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(path);
  await expect(room(page, 'Kitchen').getByText('Drawer sticks')).toBeVisible();
  await expect(page.getByRole('button', { name: 'More for “Drawer sticks”' })).toHaveCount(0);
  await check(page);
  await page.getByRole('button', { name: 'More for “Loose tile behind the door”' }).click();
  await check(page);
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  await check(page);
  await dialog(page, 'Remove this note?').getByRole('button', { name: 'Remove' }).click();
  await expect(room(page, 'Bathroom').getByText('Loose tile')).toHaveCount(0);
  await confirmation(page).getByRole('button', { name: 'Signed on paper' }).click();
  await check(page);
  await dialog(page, 'Signed on paper').getByRole('button', { name: 'Save' }).click();
  await told(page, 'Signature recorded');
  await confirmation(page).getByRole('button', { name: 'Undo: Signed on paper' }).click();
  await told(page, 'Signature removed');
  await expect(paper).toHaveCount(0);
  await phone.close();
});

test('a report can be begun long after somebody moved in', async ({ page }) => {
  const { email, paid } = await office(db);
  await signInTo(page, `/leases/${paid.id}/condition`, email, PASSWORD);
  await expect(page.getByRole('heading', { name: 'No photos yet' })).toBeVisible();
  await check(page);
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(room(page, 'Kitchen')).toBeVisible();
  // Nobody has said that they are leaving, but the page for it is there.
  await page.getByRole('link', { name: 'Move-out', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'No photos yet' })).toBeVisible();
});
