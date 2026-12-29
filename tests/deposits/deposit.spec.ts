import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import sharp from 'sharp';
import { hashPassword } from '../../src/lib/auth/password';
import { connect } from '../../src/lib/db/connect';
import { ensureRentCharges } from '../../src/lib/ledger';
import { addMonths, monthKey } from '../../src/lib/ledger/core';
import { office, PASSWORD } from '../homes/office';
import { fits, seen, signInTo } from '../lease-create/editor';
import { inputDate, shortDate } from '../support/sample-lease';

/** What becomes of a deposit. The landlord is at a computer, the tenant has a phone. */
const db = connect();
test.afterAll(() => db.$disconnect());
test.use({ viewport: { width: 1440, height: 900 } });

const first = (away: number) => new Date(`${addMonths(monthKey(new Date()), away)}-01`);
const inDays = (days: number) => new Date(Date.now() + days * 86_400_000);
/** Has lived in 3C since the fourth month before this one, for $900. This month is not paid yet. */
async function stay(
  { organizationId, propertyId }: { organizationId: string; propertyId: string },
  name: string,
  { login = false, deposit = '1800.00', recorded = true } = {},
) {
  const email = `${name.split(' ')[0].toLowerCase()}-${randomUUID()}@example.test`;
  const { id: tenantId } = await db.tenant.create({
    data: { organizationId, name, ...(login && { email }) },
  });
  if (login) {
    const passwordHash = await hashPassword(PASSWORD);
    const { id: userId } = await db.user.create({
      data: { ...{ organizationId, name, email, passwordHash }, role: 'TENANT' },
    });
    await db.tenant.update({ where: { id: tenantId }, data: { userId } });
  }
  const { id: unitId } = await db.unit.create({
    data: { organizationId, propertyId, number: '3C', status: 'OCCUPIED' },
  });
  const { id: leaseId } = await db.lease.create({
    data: {
      ...{ organizationId, unitId, startDate: first(-4), endDate: first(8) },
      ...{ monthlyRent: '900.00', deposit, status: 'ACTIVE' },
    },
  });
  await db.leaseTenant.create({ data: { organizationId, leaseId, tenantId, isPrimary: true } });
  if (recorded)
    await db.charge.create({
      data: {
        ...{ organizationId, leaseId, kind: 'DEPOSIT', amount: deposit, dueDate: first(-4) },
        ...{ description: `setup:deposit:${leaseId}`, createdAt: first(-4) },
      },
    });
  for (let away = -4; away < 0; away++) {
    const amount = 900 + (recorded && away === -4 ? Number(deposit) : 0);
    const day = first(away);
    await db.payment.create({
      data: { organizationId, leaseId, amount, status: 'SUCCEEDED', paidAt: day, createdAt: day },
    });
  }
  await ensureRentCharges(organizationId, new Date(), db);
  return { leaseId, unitId, email };
}

const part = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
/** The last line: what goes back, or what is still owed. */
const total = (page: Page, words: string, cents: string) =>
  expect(page.locator('p[data-mark]')).toHaveText(`${words}${cents}`);
async function address(page: Page, button: string, label: string, words: string) {
  await page.getByRole('button', { name: button }).click();
  await page.getByRole('textbox', { name: label }).fill(words);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('textbox', { name: label })).toHaveCount(0);
}
async function deduct(page: Page, what: string, amount: string, receipt?: string) {
  await page.getByRole('button', { name: 'Add a deduction' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add deduction' });
  await dialog.getByLabel('What for').fill(what);
  await dialog.getByLabel('Amount').fill(amount);
  if (receipt)
    await dialog.getByLabel('Add receipt').setInputFiles({
      name: receipt,
      mimeType: 'image/jpeg',
      buffer: await sharp({ create: { width: 600, height: 800, channels: 3, background: '#eee' } })
        .jpeg()
        .toBuffer(),
    });
  await dialog.getByRole('button', { name: 'Add deduction' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(part(page, 'Deductions').getByRole('button', { name: what })).toBeVisible();
}
/** Where a link leads is a PDF, and it opens for whoever sees the link. */
async function opens(page: Page, name: string) {
  const href = await page.getByRole('link', { name, exact: true }).getAttribute('href');
  const answer = await page.request.get(href!);
  expect([answer.status(), answer.headers()['content-type']]).toEqual([200, 'application/pdf']);
  expect((await answer.body()).subarray(0, 5).toString()).toBe('%PDF-');
}
/** On a phone a message lies over what comes next. */
async function dismiss(page: Page, words: string) {
  const message = page.getByRole('status').filter({ hasText: words });
  await message.getByRole('button', { name: 'Dismiss' }).click();
  await expect(message).toHaveCount(0);
}
/** As a person sees it, and as an accessibility check does. */
async function check(page: Page) {
  await seen(page);
  await fits(page);
}

test('a deposit goes back after somebody has left', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const morgan = await office(db);
  const { leaseId, unitId, email } = await stay(morgan, 'Nora Quinn', { login: true });
  await signInTo(page, `/leases/${leaseId}?tab=agreement`, morgan.email, PASSWORD);

  // They leave. From then on it waits on Today.
  await page.getByRole('button', { name: 'Terminate lease', exact: true }).click();
  const ending = page.getByRole('dialog', { name: 'Terminate this lease?' });
  await ending.getByRole('button', { name: 'Terminate lease' }).click();
  await expect(ending).toHaveCount(0);
  await page.goto('/dashboard');
  const task = page.getByRole('listitem').filter({ hasText: '$1,800 deposit to return' });
  await task.getByRole('link', { name: /^Open/ }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Maple Court 3C · Deposit');
  await expect(part(page, 'Held').getByRole('definition')).toHaveText('$1,800.00');
  await expect(part(page, 'Unpaid').getByRole('definition')).toHaveText('−$900.00');
  await total(page, 'To return', '$900.00');

  // What is taken off it, with the receipt.
  const send = page.getByRole('button', { name: 'Send', exact: true });
  await address(page, 'Add: Your address', 'Your address', '500 Congress Ave\nAustin TX 78701');
  await address(page, 'Add: Note', 'Note', 'The second key is still missing.');
  await deduct(page, 'Broken blind', '137.50', 'blind.jpg');
  await total(page, 'To return', '$762.50');
  await expect(part(page, 'Deductions').getByRole('link', { name: 'blind.jpg' })).toBeVisible();
  await expect(send).toBeEnabled();

  // Texas gives 30 days. They have agreed on another one, and go back to that after all.
  const side = part(page, 'Statement');
  const by = side.getByRole('definition');
  await expect(by).toHaveText(`${shortDate(inDays(30))}30 days · Edit`);
  const until = async (day: string) => {
    await side.getByRole('button', { name: 'Edit: Return by' }).click();
    await side.getByLabel('Return by').fill(day);
    await check(page);
    await side.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(side.getByLabel('Return by', { exact: true })).toHaveCount(0);
  };
  await until(inputDate(inDays(45)));
  await expect(by).toHaveText(`${shortDate(inDays(45))}Instead of ${shortDate(inDays(30))} · Edit`);
  await check(page);
  await until('');
  await expect(by).toHaveText(`${shortDate(inDays(30))}30 days · Edit`);
  await opens(page, 'Preview');

  // The tenant says where it should go, and learns nothing of the rest yet.
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const theirs = await phone.newPage();
  await signInTo(theirs, '/home', email, PASSWORD);
  await theirs.getByRole('link', { name: 'Add your new address' }).click();
  await theirs.getByRole('textbox', { name: 'Address' }).fill('7 Harbor St\nMiami FL 33101');
  await check(theirs);
  await theirs.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(theirs.getByRole('button', { name: 'Edit: Address' })).toBeVisible();
  await expect(theirs.getByText(/Broken blind|762/)).toHaveCount(0);
  await theirs.goto('/home');
  await expect(theirs.getByText('Goes to 7 Harbor St, Miami FL 33101')).toBeVisible();

  // The page at the landlord's has not heard of it. Nothing is sent that they haven't seen.
  await send.click();
  const last = page.getByRole('dialog', { name: 'Send the statement?' });
  await expect(last.getByRole('checkbox', { name: 'Email Nora Quinn' })).toBeChecked();
  await last.getByText('Check', { exact: true }).click();
  await last.getByLabel('Check number').fill('1042');
  await check(page);
  await last.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(
    last.getByText('Something changed in the meantime. Look at it again.'),
  ).toBeVisible();
  await expect(page.getByText('7 Harbor St')).toBeVisible();
  await last.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByText('Statement sent')).toBeVisible();
  await total(page, 'Returned', '$762.50');
  await expect(side.getByRole('term')).toHaveText(['Sent', 'Returned', 'By email']);
  await expect(side.getByText('Check 1042')).toBeVisible();
  await expect(side.getByText('Nora Quinn', { exact: true })).toBeVisible();
  // It stays as it was sent.
  await expect(page.getByRole('button', { name: /^(Add|Edit|Broken blind)/ })).toHaveCount(1);
  await opens(page, 'Letter');
  await check(page);
  const emails = { organizationId: morgan.organizationId, kind: 'DEPOSIT' };
  const told = async () =>
    (await db.emailDelivery.findMany({ where: emails })).map(({ recipient, body }) => [
      recipient,
      /\$762\.50[^]*The second key is still missing\./.test(body),
    ]);
  await expect.poll(told).toEqual([[email, true]]);

  // It never got there, they say. Once more, but not twice in a minute.
  await page.getByRole('button', { name: 'Email again' }).click();
  await expect(page.getByText('Just sent. Try again in a minute.')).toBeVisible();
  await db.emailDelivery.updateMany({
    where: emails,
    data: { sentAt: new Date(Date.now() - 120_000) },
  });
  await page.getByRole('button', { name: 'Email again' }).click();
  await expect(page.getByText('Email recorded, not sent')).toBeVisible();
  expect(await told()).toEqual([
    [email, true],
    [email, true],
  ]);

  // Now the tenant sees all of it.
  await theirs.goto('/home');
  await expect(theirs.getByText('$762.50 returned')).toBeVisible();
  await check(theirs);
  await theirs.getByRole('link', { name: 'Open the deposit' }).click();
  await expect(part(theirs, 'Deductions').getByText('Broken blind')).toBeVisible();
  await expect(part(theirs, 'Deductions').getByRole('link', { name: 'blind.jpg' })).toBeVisible();
  await total(theirs, 'Returned', '$762.50');
  await expect(theirs.getByText('The second key is still missing.')).toBeVisible();
  await opens(theirs, 'Letter');
  await check(theirs);

  // The home keeps it for a while, and so does the ledger.
  await page.goto(`/properties?home=${unitId}`);
  const panel = page.getByRole('complementary', { name: 'Maple Court 3C' });
  await expect(panel.getByText('$762.50 returned')).toBeVisible();
  await panel.getByRole('link', { name: 'Nora Quinn' }).last().click();

  // Something was wrong after all.
  await page.getByRole('button', { name: 'Reopen' }).click();
  const again = page.getByRole('dialog', { name: 'Reopen this statement?' });
  await check(page);
  await again.getByRole('button', { name: 'Reopen' }).click();
  await expect(page.getByText('Statement reopened')).toBeVisible();
  await total(page, 'To return', '$762.50');
  await expect(send).toBeEnabled();
  await theirs.goto(`/deposit?lease=${leaseId}`);
  await expect(theirs.getByRole('button', { name: 'Edit: Address' })).toBeVisible();
  await expect(theirs.getByText('Broken blind')).toHaveCount(0);
  await phone.close();
});

test('a deposit from before the app doesn’t cover all of it', async ({ page }) => {
  const morgan = await office(db);
  const { leaseId } = await stay(morgan, 'Omar Reyes', { deposit: '1000.00', recorded: false });
  // Florida wants a letter by certified mail that says where to object.
  const { propertyId } = morgan;
  await db.property.update({ where: { id: propertyId }, data: { state: 'FL', city: 'Miami' } });
  // Closed before there were statements: nothing has been begun for this one.
  // It was yesterday, or today on the first: they owe the rent of this month.
  const yesterday = Date.parse(new Date().toISOString().slice(0, 10)) - 86_400_000;
  await db.lease.update({
    where: { id: leaseId },
    data: {
      status: 'TERMINATED',
      moveOutDate: new Date(Math.max(yesterday, first(0).getTime())),
    },
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await signInTo(page, `/leases/${leaseId}/deposit`, morgan.email, PASSWORD);
  await expect(part(page, 'Held').getByRole('definition')).toHaveText('$1,000.00');
  await page.getByRole('button', { name: 'Edit the deposit' }).click();
  await page.getByRole('textbox', { name: 'Security deposit' }).fill('950');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(part(page, 'Held').getByRole('definition')).toHaveText('$950.00');
  await deduct(page, 'Living room carpet', '1,250.00');
  await total(page, 'Still owed', '$1,200.00');
  const send = page.getByRole('button', { name: 'Send', exact: true });
  await expect(page.getByText('Add your address first.')).toBeVisible();
  await expect(send).toBeDisabled();
  await address(page, 'Add: Your address', 'Your address', '9 Ocean Dr\nMiami FL 33139');
  await expect(page.getByText('Add your address first.')).toHaveCount(0);
  await check(page);

  // Nothing goes back, so nobody has to say how.
  await send.click();
  const last = page.getByRole('dialog', { name: 'Send the statement?' });
  await expect(last.getByRole('radio')).toHaveCount(0);
  await expect(last.getByRole('term')).toHaveText(['Still owed', 'Certified mail']);
  await expect(last.getByRole('definition')).toHaveText(['$1,200.00', 'Omar Reyes']);
  // There is nobody to email, so it is a letter, and goes out today.
  const sentOn = last.getByLabel('Sent on');
  await expect(sentOn).toHaveValue(inputDate(new Date()));
  await check(page);
  await last.getByRole('button', { name: 'Mark as sent' }).click();
  const marked = page.getByText('Statement marked as sent');
  await expect(marked).toBeVisible();
  await opens(page, 'Print letter');
  await check(page);
  await dismiss(page, 'Statement marked as sent');

  // It was yesterday. They have the letter already, and it has the right day now.
  await page.getByRole('button', { name: 'Reopen' }).click();
  await page
    .getByRole('dialog', { name: 'Reopen this statement?' })
    .getByRole('button', { name: 'Reopen' })
    .click();
  await dismiss(page, 'Statement reopened');
  await send.click();
  await sentOn.fill(inputDate(inDays(-1)));
  await expect(last.getByRole('term')).toHaveText(['Still owed']);
  await last.getByRole('button', { name: 'Mark as sent' }).click();
  await expect(marked).toBeVisible();
  await expect(part(page, 'Statement').getByRole('definition')).toHaveText(
    `${shortDate(inDays(-1))}Recorded ${shortDate(new Date())}Morgan Manager`,
  );
  await opens(page, 'Letter');
  await check(page);
  // The rest is owed like any other money.
  await page.goto(`/leases/${leaseId}/ledger`);
  await expect(page.getByText('$1,200.00', { exact: true }).first()).toBeVisible();
});
