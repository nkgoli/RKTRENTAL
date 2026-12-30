import { describe, expect, it } from 'vitest';
import { pipelineCounts, stageOf, stageSelect } from '../../src/lib/applications/pipeline';
import { connect } from '../../src/lib/db/connect';
import { computeBalance, toCents } from '../../src/lib/ledger/core';
import { loadLeasing } from '../../src/lib/leasing/load';
import { rowsOf } from '../../src/lib/leasing/steps';
import { PHOTO_WIDTHS, type PhotoSize } from '../../src/lib/listings/core';
import { openHomes } from '../../src/lib/listings/offered';
import { photoKey } from '../../src/lib/listings/photos';
import { loadRules } from '../../src/lib/rules/load';
import { createStorageAdapter } from '../../src/lib/storage/config';
import { photoLimits } from '../../src/lib/storage/photo-limits';

describe('seeded database audit', () => {
  const verify = process.env.DEMO_SEED_VERIFY === '1' ? it : it.skip;
  verify('has non-overlapping terms, settled balances, snapshots, and fake contacts', async () => {
    const db = connect();
    try {
      const organizationId = 'seed-rocket-rental';
      const [properties, units, leases, tenants, applications, documents] = await Promise.all([
        db.property.findMany({ where: { organizationId } }),
        db.unit.findMany({ where: { organizationId } }),
        db.lease.findMany({ where: { organizationId }, include: { charges: true, payments: true,
          tenants: { include: { tenant: true } } } }),
        db.tenant.findMany({ where: { organizationId } }),
        db.application.findMany({ where: { organizationId } }),
        db.document.findMany({ where: { organizationId } }),
      ]);
      expect(properties).toHaveLength(8);
      expect(units).toHaveLength(69);
      expect(leases.length).toBeGreaterThan(350);
      expect(documents.length).toBeGreaterThan(30);
      const [lateFees, returned, refunds, reports, maintenance] = await Promise.all([
        db.charge.count({ where: { organizationId, kind: 'LATE_FEE' } }),
        db.payment.count({ where: { organizationId, status: 'FAILED' } }),
        db.payment.count({ where: { organizationId, status: 'REFUNDED' } }),
        db.screeningReport.findMany({ where: { organizationId }, select: { status: true } }),
        db.maintenanceRequest.findMany({ where: { organizationId },
          include: { photos: { include: { document: true } } } }),
      ]);
      expect(lateFees).toBeGreaterThan(0);
      expect(returned).toBeGreaterThan(0);
      expect(refunds).toBeGreaterThan(0);
      expect(new Set(reports.map((report) => report.status))).toEqual(new Set(['invited', 'pending', 'complete', 'archived']));
      // The Applications page has somebody at each of its three stages.
      const stages = await db.application.findMany({ where: { organizationId }, select: stageSelect });
      const { awaitingConsent, screening, ready } = pipelineCounts(stages.map((row) => stageOf(row, [])));
      expect(Math.min(awaitingConsent, screening, ready)).toBeGreaterThan(0);
      for (const unit of units) expect(maintenance.filter((request) => request.unitId === unit.id).length).toBeGreaterThanOrEqual(10);
      // Nothing has happened yet that is still to come, whichever day the data is made on.
      const later = { gt: new Date() };
      expect(await Promise.all([
        db.lease.count({ where: { organizationId, createdAt: later } }),
        db.leaseEvent.count({ where: { organizationId, createdAt: later } }),
        db.leaseEvent.count({ where: { organizationId, kind: 'RENEWED', lease: { status: 'DRAFT' } } }),
        db.payment.count({ where: { organizationId, OR: [{ createdAt: later }, { paidAt: later }] } }),
        db.expense.count({ where: { organizationId, occurredOn: later } }),
        db.otherIncome.count({ where: { organizationId, receivedOn: later } }),
        db.maintenanceRequest.count({ where: { organizationId, OR: [{ createdAt: later }, { completedAt: later }] } }),
        db.application.count({ where: { organizationId, OR: [{ appliedAt: later }, { decidedAt: later }] } }),
        db.depositReturn.count({ where: { organizationId, OR: [{ createdAt: later }, { sentAt: later }] } }),
        db.emailDelivery.count({ where: { organizationId, sentAt: later } }),
      ])).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
      // Whoever was declined lately can be shown the email about it, which nobody got.
      const letters = await db.emailDelivery.findMany({ where: { organizationId, kind: 'DECLINE' },
        select: { status: true, html: true } });
      expect(letters.length).toBeGreaterThan(0);
      expect(letters.every(({ status, html }) => status === 'RECORDED' && html?.includes('already been rented'))).toBe(true);
      const byUnit = new Map<string, typeof leases>();
      for (const lease of leases) {
        byUnit.set(lease.unitId, [...(byUnit.get(lease.unitId) ?? []), lease]);
        if (lease.status !== 'DRAFT') {
          expect([1, 2]).toContain(lease.templateVersion);
          expect(lease.termsSnapshot).toBeTruthy();
          const snapshot = lease.termsSnapshot as { template?: { version?: number } } | null;
          expect(snapshot?.template?.version).toBe(lease.templateVersion);
          // Every lease reads as a finished one: no blanks, and the general wording's own names.
          const wording = JSON.stringify((lease.termsSnapshot as { items?: unknown }).items);
          expect(wording).not.toMatch(/\{\{|lessee signs/i);
          expect(wording).toContain('Demo Holdings LLC (“Landlord”)');
        }
        const charges = lease.charges.map((row) => ({ leaseId: row.leaseId, kind: row.kind,
          amountCents: toCents(row.amount), dueDate: row.dueDate, description: row.description }));
        const payments = lease.payments.map((row) => ({ leaseId: row.leaseId,
          amountCents: toCents(row.amount), status: row.status, paidAt: row.paidAt }));
        const balance = computeBalance(charges, payments);
        expect(balance.chargedCents).toBe(balance.paidCents + balance.outstandingCents);
        expect(balance.creditCents).toBeGreaterThanOrEqual(0);
      }
      for (const rows of byUnit.values()) {
        rows.sort((a, b) => a.startDate.getTime() - b.startDate.getTime());
        for (let index = 1; index < rows.length; index++) {
          expect(rows[index]!.startDate.getTime()).toBeGreaterThan(rows[index - 1]!.endDate.getTime());
        }
      }
      expect(tenants.every((tenant) => tenant.email?.endsWith('@example.com') && /555-01\d\d/.test(tenant.phone ?? ''))).toBe(true);
      expect(applications.every((application) => application.applicantEmail?.endsWith('@example.com'))).toBe(true);
      expect(new Set(applications.map((application) => application.status))).toEqual(
        new Set(['SUBMITTED', 'SCREENING', 'REVIEW', 'APPROVED', 'DECLINED']));
      const groupRows = await db.applicationGroup.findMany({ where: { organizationId } });
      const groups = new Map<string, typeof applications>();
      for (const application of applications) {
        expect(application.applicationGroupId).toBeTruthy();
        const key = application.applicationGroupId!;
        groups.set(key, [...(groups.get(key) ?? []), application]);
      }
      expect(groupRows.map((group) => group.id).sort()).toEqual([...groups.keys()].sort());
      for (const row of groupRows) {
        const members = groups.get(row.id)!;
        expect(row.unitId).toBe(members[0]!.unitId);
        expect(members.some((member) => member.status === row.status)).toBe(true);
      }
      expect(groupRows.some((row) => row.archivedAt)).toBe(true);
      expect(groupRows.some((row) => !row.archivedAt)).toBe(true);
      expect(groups.size).toBeGreaterThan(200);
      for (const members of groups.values()) {
        expect(members.length).toBeGreaterThanOrEqual(1);
        expect(members.length).toBeLessThanOrEqual(3);
        expect(new Set(members.map((member) => member.unitId)).size).toBe(1);
        expect(new Set(members.map((member) => member.appliedAt.getTime())).size).toBe(1);
      }
      const now = new Date();
      for (const rows of byUnit.values()) {
        for (const [index, lease] of rows.entries()) {
          const prior = rows[index - 1];
          if (prior && prior.tenants.map((member) => member.tenantId).join(',') ===
            lease.tenants.map((member) => member.tenantId).join(',')) continue;
          const approved = groups.get(`demo-group-${lease.id}-approved`);
          expect(approved, `Missing approved group for ${lease.id}`).toBeDefined();
          expect(approved?.every((member) => member.status === 'APPROVED')).toBe(true);
          expect(approved?.map((member) => member.applicantEmail).sort()).toEqual(
            lease.tenants.map((member) => member.tenant.email).sort());
          expect(approved?.map((member) => member.applicantName).sort()).toEqual(
            lease.tenants.map((member) => member.tenant.name).sort());
          if (lease.startDate >= new Date(now.getTime() - 730 * 86_400_000)) {
            expect(groups.get(`demo-group-${lease.id}-other`)).toBeDefined();
          }
        }
      }
      // The last people to leave have their statement, with a letter and an email.
      const statements = await db.depositReturn.findMany({ where: { organizationId, sentAt: { not: null } },
        include: { letter: true, charges: true, lease: { include: { tenants: { include: { tenant: true } } } } } });
      expect(statements.length).toBeGreaterThan(1);
      for (const { id, sentAt, letter, charges, lease } of statements) {
        expect(letter?.mimeType).toBe('application/pdf');
        expect(charges.filter((charge) => charge.kind === 'DEPOSIT').length).toBeGreaterThan(0);
        const mails = await db.emailDelivery.findMany({ where: { organizationId, kind: 'DEPOSIT', eventKey: { startsWith: `deposit:${id}:` } } });
        expect(mails.map((mail) => [mail.recipient, mail.sentAt])).toEqual(
          lease.tenants.map(({ tenant }) => [tenant.email, sentAt]));
      }
      // Leasing has a home at each step to its next tenants, and leases that end, were offered and are written.
      const leasing = await loadLeasing({ role: 'MANAGER', organizationId }, now, { client: db });
      expect(leasing.rules).toEqual({ incomeTimes: 3, credit: 650 });
      const steps = (group: 'fill' | 'renew') => new Set(rowsOf(leasing, group).map((row) => row.at));
      expect(steps('fill')).toEqual(new Set([0, 1, 2, 3, 4]));
      expect(steps('renew')).toEqual(new Set([0, 1, 3]));
      const limits = photoLimits(process.env);
      for (const property of properties) {
        const gallery = documents.filter((document) => document.kind === 'PHOTO' && document.propertyId === property.id);
        expect(gallery.length).toBeGreaterThanOrEqual(4);
        expect(gallery.length).toBeLessThanOrEqual(7);
        expect(gallery.length).toBeLessThanOrEqual(limits.perProperty);
        expect(gallery.filter((photo) => photo.isCover)).toHaveLength(1);
        expect(gallery.map((photo) => photo.sortOrder).sort((a, b) => (a ?? 0) - (b ?? 0)))
          .toEqual(Array.from({ length: gallery.length }, (_, index) => index));
      }
      for (const unit of units) {
        const gallery = documents.filter((document) => document.kind === 'PHOTO' && document.unitId === unit.id);
        expect(gallery.length).toBeGreaterThanOrEqual(1);
        expect(gallery.length).toBeLessThanOrEqual(3);
        expect(gallery.length).toBeLessThanOrEqual(limits.perUnit);
        expect(gallery.filter((photo) => photo.isCover)).toHaveLength(1);
        expect(gallery.map((photo) => photo.sortOrder).sort((a, b) => (a ?? 0) - (b ?? 0)))
          .toEqual(Array.from({ length: gallery.length }, (_, index) => index));
      }
      const pictured = maintenance.filter((request) => request.photos.length > 0);
      expect(pictured.length / maintenance.length).toBeGreaterThanOrEqual(0.4);
      expect(pictured.length / maintenance.length).toBeLessThanOrEqual(0.6);
      expect(pictured.some((request) => request.tenantId)).toBe(true);
      for (const request of pictured) {
        expect(request.photos.length).toBeGreaterThanOrEqual(1);
        expect(request.photos.length).toBeLessThanOrEqual(3);
        for (const photo of request.photos) {
          expect(photo.document?.caption).toBe(request.title);
          expect(photo.document?.leaseId).toBeTruthy();
          expect(photo.document?.storageKey).toBe(photo.storageKey);
        }
      }
      const storage = createStorageAdapter(process.env);
      // Every vacant home nobody has signed for yet is on the landlord's public page, with its photos.
      const offered = (await openHomes('rocketrental-demo', db))!.homes;
      const free = units.filter((unit) => unit.status === 'VACANT' && !leases.some((lease) =>
        lease.unitId === unit.id && lease.status === 'ACTIVE' && lease.startDate > now));
      expect(offered).toHaveLength(free.length);
      expect(offered.length).toBeGreaterThan(1);
      for (const { photos, rentCents } of offered) {
        expect(rentCents).toBeGreaterThan(0);
        expect(photos.length).toBeGreaterThanOrEqual(5);
        for (const { id } of photos) for (const size of Object.keys(PHOTO_WIDTHS) as PhotoSize[])
          expect(await storage.get(photoKey(organizationId, id, size)), `${id}-${size}`).not.toBeNull();
      }
      // The last to move in and the next to leave have walked through their homes.
      const conditions = await db.conditionReport.findMany({ where: { organizationId },
        include: { rooms: { include: { entries: { include: { photo: true } } } } } });
      // Those of the last to move in, and of the last to leave.
      expect(conditions.filter((report) => report.at === 'MOVE_IN')).toHaveLength(7);
      expect(conditions.filter((report) => report.landlordOn && !report.tenantOn)).toHaveLength(1);
      for (const { rooms, landlordOn, tenantOn } of conditions) {
        const entries = rooms.flatMap((room) => room.entries);
        expect(entries.filter((entry) => entry.photo)).toHaveLength(4);
        expect(entries.filter((entry) => entry.text).length).toBeGreaterThanOrEqual(3);
        for (const day of [landlordOn, tenantOn, ...entries.map((entry) => entry.createdAt)])
          expect((day ?? now).getTime()).toBeLessThanOrEqual(now.getTime());
      }
      // People write to each other, and two of them wait to be read.
      const conversations = await db.conversation.findMany({ where: { organizationId },
        include: { messages: { include: { message: true } }, readers: true,
          tenants: { include: { tenant: { include: { user: true } } } } } });
      expect(conversations.filter((one) =>
        one.asked > Math.max(one.answered, ...one.readers.map(({ seen }) => seen)))).toHaveLength(2);
      const said = conversations.flatMap((one) => one.messages.map(({ message }) => ({ ...message, one })));
      expect(new Set(said.map(({ id }) => id)).size).toBe(14);
      expect(new Set(said.filter(({ everyoneAt }) => everyoneAt).map(({ id }) => id)).size).toBe(1);
      for (const { side, byId, createdAt, one } of said) {
        expect(createdAt.getTime()).toBeLessThanOrEqual(now.getTime());
        const writer = side === 'TENANT' && one.tenants.find(({ tenantId }) => tenantId === byId);
        if (side === 'TENANT') expect(writer && writer.tenant.user?.passwordHash).toBeTruthy();
      }
      // Everybody who rented at the time has been told of the house rules.
      const page = await loadRules(organizationId, { client: db, now, email: true });
      const rules = page.groups.flatMap((group) => group.rules);
      const named = Map.groupBy(page.groups, ({ rules: [rule] }) => rule?.title);
      expect(named.get('Quiet hours')).toMatchObject([{ name: 'All homes' }]);
      expect(named.get('Grills and open flames')).toMatchObject([{ name: 'Harbor View Lofts' }]);
      expect(named.get('Second parking space')).toHaveLength(1);
      expect(rules.every(({ told }) => told.mail && typeof told.mail === 'object' && told.mail.state === 'kept')).toBe(true);
      expect(rules.filter(({ files }) => files.length).map(({ title, told }) => [title, told.missed]))
        .toEqual([['Second parking space', '']]);
      let nextDocument = 0;
      await Promise.all(Array.from({ length: 24 }, async () => {
        while (nextDocument < documents.length) {
          const document = documents[nextDocument++]!;
          const file = await storage.get(document.storageKey);
          expect(file, `Missing stored file for ${document.id}`).not.toBeNull();
          expect(file!.body.byteLength).toBe(Number(document.sizeBytes));
          if (document.conditionEntryId || document.messageId || document.houseRuleId) {
            // The app keeps these the way it keeps the photos of a phone.
            expect(document.mimeType).toBe('image/jpeg');
            expect(Array.from(file!.body.slice(0, 3))).toEqual([255, 216, 255]);
          } else if (document.kind === 'PHOTO') {
            expect(Number(document.sizeBytes)).toBeGreaterThan(1_500);
            expect(Number(document.sizeBytes)).toBeLessThan(40_000);
            expect(document.mimeType).toBe('image/png');
            expect(Array.from(file!.body.slice(0, 8))).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
          }
        }
      }));
      console.log(`Photo audit: ${documents.filter((document) => document.propertyId).length} property, ${documents.filter((document) => document.unitId).length} unit, ${maintenance.reduce((sum, request) => sum + request.photos.length, 0)} maintenance across ${pictured.length}/${maintenance.length} requests; ${documents.length} stored files verified.`);
    } finally {
      await db.$disconnect();
    }
  }, 30000);
});
