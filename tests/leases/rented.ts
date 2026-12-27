import { randomUUID } from 'node:crypto';
import type { Browser, ViewportSize } from '@playwright/test';
import type { PrismaClient } from '@prisma/client';
import { hashPassword } from '../../src/lib/auth/password';
import { ensureRentCharges } from '../../src/lib/ledger/store';
import { office, PASSWORD } from '../homes/office';
import { signInTo } from '../lease-create/editor';
import { days } from '../support/sample-lease';

/** Alex Rivera's lease at Maple Court 2A: $1,850, due on the 1st, and paid for all five months. */
export async function rented(db: PrismaClient) {
  const home = await office(db);
  const { organizationId, propertyId, paid } = home;
  await ensureRentCharges(organizationId, new Date(), db);
  const { id, unitId, tenantId } = paid;
  const user = async (role: 'TENANT' | 'OWNER', name: string) =>
    db.user.create({
      data: {
        ...{ organizationId, role, name, passwordHash: await hashPassword(PASSWORD) },
        email: `${name.split(' ')[0].toLowerCase()}-${randomUUID()}@example.test`,
      },
    });
  /** Gives one of the tenants an account. */
  const joins = async (who: string) => {
    const { name } = await db.tenant.findUniqueOrThrow({ where: { id: who } });
    const account = await user('TENANT', name);
    await db.tenant.update({
      where: { id: who },
      data: { userId: account.id, email: account.email },
    });
    return account.email;
  };
  const alex = await joins(tenantId);
  const read = () => db.lease.findUniqueOrThrow({ where: { id } });
  /** Both sides sign it in the app, as it says now. */
  const signs = async () => {
    const { startDate, endDate, tenants, unit } = await db.lease.findUniqueOrThrow({
      where: { id },
      include: {
        tenants: { include: { tenant: { include: { user: true } } } },
        unit: { include: { property: true } },
      },
    });
    const owner = await user('OWNER', 'Olive Owner');
    await db.property.update({ where: { id: propertyId }, data: { ownerId: owner.id } });
    const parties = [
      { ...owner, tenant: null },
      ...tenants.map(({ tenant }) => ({ ...tenant.user!, tenant: tenant.id })),
    ].map(({ id: userId, role, name, email, tenant }) => ({
      ...{ role, tenantId: tenant, userId, expectedName: name, expectedEmail: email },
    }));
    const { name, street, city, state, postalCode } = unit.property;
    const snapshot = {
      property: { id: propertyId, name, street, city, state, postalCode },
      unit: { id: unitId, number: unit.number },
      ...{ startDate: startDate.toISOString(), endDate: endDate.toISOString() },
      ...{ monthlyRent: '1850', rentDueDay: 1, deposit: '0', petDeposit: '0' },
      ...{ lateFee: '75', graceDays: 5, occupants: null, parties },
    };
    const agreement = await db.leaseAgreement.create({
      data: {
        ...{ organizationId, leaseId: id, version: 1, snapshotHash: 'a'.repeat(64) },
        ...{ snapshot, parties: { create: parties } },
      },
    });
    const signedAt = days.before(startDate, 7);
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
  const signsIn = async (browser: Browser, viewport: ViewportSize, email = alex) => {
    const portal = await (await browser.newContext({ viewport })).newPage();
    await signInTo(portal, '/lease', email, PASSWORD);
    return portal;
  };
  return { ...home, id, unitId, tenantId, read, joins, signs, signsIn };
}
