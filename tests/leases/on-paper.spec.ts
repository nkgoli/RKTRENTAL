import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { hashPassword } from '../../src/lib/auth/password';
import { connect } from '../../src/lib/db/connect';
import { createDraft, createHome } from '../db/home';
import { PASSWORD } from '../homes/office';
import { fits, openLease, seen, signInTo } from '../lease-create/editor';

const db = connect();
test.afterAll(() => db.$disconnect());

/** A landlord of their own with a finished draft, and somebody who runs it all. */
async function draft() {
  const home = await createHome(db);
  const email = `morgan-${randomUUID()}@example.test`;
  await db.user.create({
    data: {
      ...{ organizationId: home.organizationId, role: 'MANAGER', name: 'Morgan Manager', email },
      passwordHash: await hashPassword(PASSWORD),
    },
  });
  const { leaseId } = await createDraft(db, home);
  const read = () =>
    db.lease.findUniqueOrThrow({
      where: { id: leaseId },
      include: { documents: { orderBy: { name: 'asc' } } },
    });
  return { email, leaseId, read };
}
const scan = (name: string) => ({
  name,
  mimeType: 'application/pdf',
  buffer: Buffer.from('%PDF-1.4\n%%EOF'),
});

for (const [device, width] of [
  ['desktop', 1280],
  ['tablet', 820],
  ['phone', 390],
] as const)
  test(`a lease is printed, signed by hand, sent and taken back on a ${device}`, async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width, height: 844 });
    const { email, leaseId, read } = await draft();
    await signInTo(page, `/leases/${leaseId}?tab=agreement`, email, PASSWORD);
    const card = page.getByRole('region', { name: 'Signatures' });
    const more = card.getByLabel('More about the signatures');
    const looksRight = async () => {
      await fits(page);
      await seen(page);
    };
    await expect(card).toContainText('Not sent');
    const print = card.getByRole('link', { name: /^Print lease/ });
    const printed = await page.request.get((await print.getAttribute('href'))!);
    expect([printed.status(), printed.headers()['content-type']]).toEqual([200, 'application/pdf']);

    // Everybody signed the printout, which starts the lease.
    await card.getByRole('button', { name: 'Signed on paper' }).click();
    const paper = page.getByRole('dialog', { name: 'Signed on paper' });
    await paper.getByLabel('Upload lease').setInputFiles([scan('Page 1.pdf'), scan('Page 2.pdf')]);
    await paper.getByLabel(/^Signed on/).fill('2026-12-21');
    await looksRight();
    await paper.getByRole('button', { name: 'Save' }).click();
    await expect(card).toContainText('Signed Dec 21, 2026');
    await expect(card.getByRole('listitem')).toContainText(['Page 1.pdf', 'Page 2.pdf']);
    await looksRight();
    const signed = await read();
    expect(signed).toMatchObject({ status: 'ACTIVE', eSignStatus: 'SIGNED_ELSEWHERE' });
    expect(signed.documents.map(({ name }) => name)).toEqual(['Page 1.pdf', 'Page 2.pdf']);

    // That was another lease, so this one goes out for signature.
    await more.click();
    await card.getByRole('button', { name: 'Not signed' }).click();
    const unsigned = page.getByRole('dialog', { name: 'Mark as not signed?' });
    await looksRight();
    await unsigned.getByRole('button', { name: 'Not signed' }).click();
    await card.getByRole('button', { name: 'Send for signature' }).click();
    await expect(card).toContainText('Awaiting signatures');
    await expect(card).toContainText('Tom Tenant');
    await looksRight();

    // There is something to add to it first.
    await more.click();
    await looksRight();
    await card.getByRole('button', { name: 'Take back' }).click();
    const back = page.getByRole('dialog', { name: 'Take this lease back?' });
    await back.getByRole('button', { name: 'Take back' }).click();
    await expect(card.getByRole('button', { name: 'Send for signature' })).toBeVisible();
    // Nothing in it is different for that.
    await expect(card).not.toContainText('changed');
    await looksRight();
    expect(await read()).toMatchObject({ status: 'ACTIVE', eSignStatus: 'NOT_SENT' });
  });

test('a lease is printed while it is written', async ({ page }) => {
  const { email, leaseId } = await draft();
  await signInTo(page, '/leases', email, PASSWORD);
  await openLease(page, `draft=${leaseId}`);
  await page.getByLabel('More', { exact: true }).click();
  const asked = page
    .context()
    .waitForEvent('request', (request) => request.url().endsWith(`/leases/${leaseId}/print`));
  await page.getByRole('button', { name: 'Print', exact: true }).click();
  expect((await (await asked).response())?.status()).toBe(200);
});
