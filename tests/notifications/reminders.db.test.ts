import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { connect } from '@/lib/db/connect';
import { PaymentReminders, type ReminderActor } from '@/lib/notifications/reminders';
import type { ReminderTransport } from '@/lib/notifications/reminder-transport';
import { meeting } from '../db/meeting';

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')(
  'durable payment reminders (PostgreSQL)',
  () => {
    const db = connect();
    const org = `reminders-${randomUUID()}`;
    const other = `${org}-other`;
    const manager = `${org}-manager`;
    const actor: ReminderActor = { subjectId: manager, organizationId: org, role: 'MANAGER' };
    const now = new Date('2026-10-21T12:00:00Z');
    const clock = () => new Date(now);
    const key = () => randomUUID();
    const mock = () => ({
      name: 'mock',
      send: vi.fn(async () => ({ status: 'MOCK_RECORDED' as const })),
    });
    const service = (transport: ReminderTransport = mock(), client = db) =>
      new PaymentReminders(client, async () => transport, clock);
    const later = (ms: number, transport: ReminderTransport = mock()) =>
      new PaymentReminders(
        db,
        async () => transport,
        () => new Date(now.getTime() + ms),
      );
    const HOUR = 60 * 60_000;
    /** One that goes to only these people, ready to be sent. */
    const reviewed = async (
      s: PaymentReminders,
      leaseId: string,
      tenants: { id: string }[],
      body = 'Synthetic reviewed body',
    ) =>
      (
        await s.preview(actor, leaseId, 'EMAIL', {
          recipients: tenants.map(({ id }) => ({ tenantId: id, subject: 'Synthetic', body })),
        })
      ).id;

    beforeAll(async () => {
      await db.organization.createMany({
        data: [
          { id: org, name: 'Synthetic reminders' },
          { id: other, name: 'Isolated organization' },
        ],
      });
      await db.user.create({
        data: {
          id: manager,
          organizationId: org,
          name: 'Synthetic Manager',
          email: 'manager@example.invalid',
          role: 'MANAGER',
        },
      });
      await db.property.create({
        data: {
          id: org,
          organizationId: org,
          name: 'Synthetic Court',
          type: 'MULTI_UNIT',
          street: '1 Test St',
          city: 'Test',
          state: 'TX',
          postalCode: '00000',
        },
      });
    });
    afterAll(async () => {
      await db.paymentReminderAttempt.deleteMany({ where: { organizationId: org } });
      await db.paymentReminderPreview.deleteMany({ where: { organizationId: org } });
      await db.organization.deleteMany({ where: { id: { in: [org, other] } } });
      await db.$disconnect();
    });

    async function fixture() {
      const id = randomUUID();
      await db.unit.create({ data: { id, organizationId: org, propertyId: org, number: id } });
      const tenant = await db.tenant.create({
        data: {
          organizationId: org,
          name: 'Synthetic Tenant',
          email: `${id}@example.invalid`,
          phone: '+15005550006',
          smsRemindersEnabled: true,
        },
      });
      const second = await db.tenant.create({
        data: {
          organizationId: org,
          name: 'Synthetic Cotenant',
          email: `${id}-co@example.invalid`,
          phone: '+15005550007',
          smsRemindersEnabled: true,
        },
      });
      const lease = await db.lease.create({
        data: {
          id,
          organizationId: org,
          unitId: id,
          startDate: new Date('2026-01-01'),
          endDate: new Date('2027-01-01'),
          monthlyRent: '1000',
          deposit: '0',
          status: 'ACTIVE',
          graceDays: 3,
          tenants: { create: [tenant, second].map((t) => ({ tenantId: t.id })) },
          charges: {
            create: [
              ...['2026-09', '2026-10'].map((month) => ({
                ...{ kind: 'RENT' as const, amount: '1000', dueDate: new Date(`${month}-01`) },
                description: `rent:${id}:${month}`,
              })),
              { kind: 'LATE_FEE', amount: '50', dueDate: new Date('2026-10-21') },
              { kind: 'OTHER', amount: '500', dueDate: new Date('2026-11-01') },
            ],
          },
          payments: {
            create: [
              { status: 'SUCCEEDED', amount: '1200', paidAt: new Date('2026-10-06') },
              { status: 'PENDING', amount: '100' },
              { status: 'FAILED', amount: '1000' },
              { status: 'REFUNDED', amount: '1000' },
            ],
          },
        },
      });
      return { lease, tenant, second };
    }

    it('allocates partial payments across arrears, assessed fees and excludes future charges; scopes multiple leases', async () => {
      const { lease } = await fixture();
      const otherLease = await fixture();
      const preview = await service().preview(actor, lease.id, 'EMAIL');
      expect(preview.snapshot).toMatchObject({
        amountCents: 85000,
        pendingCents: 10000,
        propertyId: org,
        unitId: lease.unitId,
        charges: [
          { kind: 'RENT', outstandingCents: 80000 },
          { kind: 'LATE_FEE', outstandingCents: 5000 },
        ],
      });
      const snapshot = preview.snapshot as { recipients: { body: string }[] };
      expect(snapshot.recipients).toHaveLength(2);
      expect(snapshot.recipients[0].body).toContain('$850');
      expect(await service().history(actor, otherLease.lease.id)).toEqual([]);
    });

    it('binds an explicit recipient subset and edited content to the preview, dispatch and reload history', async () => {
      const { lease, second } = await fixture();
      const transport = mock();
      const s = service(transport);
      const review = {
        recipients: [
          {
            tenantId: second.id,
            subject: 'Reviewed synthetic subject',
            body: 'Reviewed synthetic body only for the chosen cotenant.',
          },
        ],
      };
      const preview = await s.preview(actor, lease.id, 'EMAIL', review);
      expect(preview.snapshot).toMatchObject({
        reviewVersion: 1,
        channel: 'EMAIL',
        recipients: [{ ...review.recipients[0], recipient: second.email }],
      });
      const result = await s.dispatch(actor, preview.id, key());
      expect(result.attempts).toHaveLength(1);
      // It is the landlord's, and an answer goes to whoever sent it.
      expect(transport.send).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          ...{ ...review.recipients[0], recipient: second.email },
          ...{ senderName: 'Synthetic reminders', replyTo: 'manager@example.invalid' },
        }),
      );
      const history = await service().history(actor, lease.id);
      expect(history[0].attempts[0]).toMatchObject({
        ...review.recipients[0],
        recipient: second.email,
        status: 'MOCK_RECORDED',
      });
      expect(history[0].snapshot).toEqual(preview.snapshot);
    });

    it('rejects foreign-lease recipients, duplicate selection and client-injected addresses or balances', async () => {
      const { lease, tenant } = await fixture();
      const foreign = await fixture();
      const s = service();
      const row = { tenantId: tenant.id, subject: 'Synthetic subject', body: 'Synthetic body' };
      await expect(
        s.preview(actor, lease.id, 'EMAIL', {
          recipients: [{ ...row, tenantId: foreign.tenant.id }],
        }),
      ).rejects.toMatchObject({ code: 'RECIPIENT_NOT_ELIGIBLE' });
      for (const invalid of [
        { recipients: [row, row] },
        { recipients: [{ ...row, recipient: 'injected@example.invalid' }] },
        { recipients: [row], amountCents: 1 },
        { recipients: [{ ...row, subject: 'Header\r\nBcc: injected@example.invalid' }] },
        { recipients: [] },
      ]) {
        await expect(s.preview(actor, lease.id, 'EMAIL', invalid as never)).rejects.toMatchObject({
          code: 'INVALID_REQUEST',
        });
      }
    });

    it('invalidates reviewed previews on opt-out, contact, ledger, channel or stored content changes', async () => {
      for (const change of ['opt-out', 'contact', 'ledger', 'channel', 'content', 'amount']) {
        const { lease, tenant } = await fixture();
        const transport = mock();
        const s = service(transport);
        const p = await s.preview(actor, lease.id, 'SMS', {
          recipients: [{ tenantId: tenant.id, subject: 'Synthetic', body: 'Reviewed SMS' }],
        });
        if (change === 'opt-out')
          await db.tenant.update({
            where: { id: tenant.id },
            data: { smsRemindersEnabled: false },
          });
        if (change === 'contact')
          await db.tenant.update({ where: { id: tenant.id }, data: { phone: '+15005550009' } });
        if (change === 'ledger')
          await db.charge.create({
            data: {
              organizationId: org,
              leaseId: lease.id,
              kind: 'OTHER',
              amount: '1',
              dueDate: new Date('2026-10-01'),
            },
          });
        const snapshot = p.snapshot as Record<string, unknown>;
        if (change === 'channel')
          await db.paymentReminderPreview.update({
            where: { id: p.id },
            data: { channel: 'EMAIL' },
          });
        if (change === 'content')
          await db.paymentReminderPreview.update({
            where: { id: p.id },
            data: {
              snapshot: {
                ...snapshot,
                recipients: [
                  {
                    tenantId: tenant.id,
                    recipient: tenant.phone,
                    subject: 'Synthetic',
                    body: 'Altered after preview',
                  },
                ],
              } as never,
            },
          });
        if (change === 'amount')
          await db.paymentReminderPreview.update({
            where: { id: p.id },
            data: { snapshot: { ...snapshot, amountCents: 1 } as never },
          });
        await expect(s.dispatch(actor, p.id, key())).rejects.toMatchObject({
          code: 'STALE_PREVIEW',
        });
        expect(transport.send).not.toHaveBeenCalled();
      }
    });

    it('asks somebody who moved out for what is left, never for a deposit that was given back', async () => {
      const { lease } = await fixture();
      const preview = () => service().preview(actor, lease.id, 'EMAIL');
      // October's rent is for after they left, and the $1,200 covers September and the fee.
      await db.lease.update({
        where: { id: lease.id },
        data: { status: 'ENDED', endDate: new Date('2026-09-30') },
      });
      await expect(preview()).rejects.toMatchObject({ code: 'NOT_OVERDUE' });
      await db.charge.create({
        data: {
          organizationId: org,
          leaseId: lease.id,
          kind: 'DEPOSIT',
          amount: '1000',
          dueDate: new Date('2026-01-01'),
        },
      });
      await expect(preview()).rejects.toMatchObject({ code: 'NOT_OVERDUE' });
      // Only part of the deposit went back, so the rest of it covers part of what is owed.
      await db.payment.updateMany({
        where: { leaseId: lease.id, status: 'REFUNDED' },
        data: { amount: '400' },
      });
      expect((await preview()).snapshot).toMatchObject({ amountCents: 45000 });
    });

    it('asks before somebody gets another one, whatever it says, and only about them', async () => {
      const { lease, tenant, second } = await fixture();
      const transport = mock();
      const s = service(transport);
      const asked = { code: 'REMINDER_ALREADY_DISPATCHED', status: 409 };
      const first = await reviewed(s, lease.id, [tenant], 'First');
      const operationKey = key();
      await Promise.all([
        s.dispatch(actor, first, operationKey),
        s.dispatch(actor, first, operationKey),
      ]);
      expect(transport.send).toHaveBeenCalledTimes(1);

      const next = await reviewed(s, lease.id, [tenant], 'Second');
      const nextKey = key();
      await expect(s.dispatch(actor, next, nextKey)).rejects.toMatchObject(asked);
      // Whoever lives with them hasn't got one yet.
      await s.dispatch(actor, await reviewed(s, lease.id, [second], 'Other'), key());
      const both = await reviewed(s, lease.id, [tenant, second], 'Both');
      await expect(s.dispatch(actor, both, key())).rejects.toMatchObject(asked);
      // Another way to reach them is chosen on purpose.
      const text = await s.preview(actor, lease.id, 'SMS');
      await s.dispatch(actor, text.id, key());
      expect(transport.send).toHaveBeenCalledTimes(4);

      // Nothing was reserved while they were asked, so it is the same one that goes out now.
      const { attempts } = await s.dispatch(actor, next, nextKey, true);
      expect(attempts).toMatchObject([
        { recipient: tenant.email, body: 'Second', status: 'MOCK_RECORDED' },
      ]);
      expect(transport.send).toHaveBeenCalledTimes(5);
    });

    it('asks for half a day, also past midnight', async () => {
      const { lease, tenant } = await fixture();
      const s = service();
      await s.dispatch(actor, await reviewed(s, lease.id, [tenant]), key());
      const soon = later(12 * HOUR - 1000);
      await expect(
        soon.dispatch(actor, await reviewed(soon, lease.id, [tenant]), key()),
      ).rejects.toMatchObject({ code: 'REMINDER_ALREADY_DISPATCHED' });
      const transport = mock();
      const then = later(12 * HOUR, transport);
      await then.dispatch(actor, await reviewed(then, lease.id, [tenant]), key());
      expect(transport.send).toHaveBeenCalledTimes(1);
    });

    it('sends no more than ten in a day about one lease, however it is asked', async () => {
      const { lease, tenant, second } = await fixture();
      const transport = mock();
      const s = service(transport);
      const send = async (from = s, tenants = [tenant]) =>
        from.dispatch(actor, await reviewed(from, lease.id, tenants), key(), true);
      const failing = service({ name: 'mock', send: async () => ({ status: 'FAILED' as const }) });
      // Those that never left don't count.
      for (let i = 0; i < 3; i++) await send(failing);
      for (let i = 0; i < 9; i++) await send();
      await send(s, [second]);
      expect(transport.send).toHaveBeenCalledTimes(10);
      const enough = { code: 'REMINDER_LIMIT', status: 429 };
      await expect(send()).rejects.toMatchObject(enough);
      await expect(send(s, [second])).rejects.toMatchObject(enough);
      const text = await s.preview(actor, lease.id, 'SMS');
      await s.dispatch(actor, text.id, key());
      expect(transport.send).toHaveBeenCalledTimes(12);
      await expect(send(later(24 * HOUR - 1000, transport))).rejects.toMatchObject(enough);
      await send(later(24 * HOUR, transport));
      expect(transport.send).toHaveBeenCalledTimes(13);
    });

    it('sends one of two that are sent at the same moment', async () => {
      const { lease, tenant } = await fixture();
      const clients = [connect(), connect()];
      const send = vi.fn(async () => ({ status: 'ACCEPTED' as const }));
      const bothCame = meeting(2);
      try {
        const sent = await Promise.allSettled(
          await Promise.all(
            clients.map(async (client) => {
              const id = await reviewed(service({ name: 'test', send }), lease.id, [tenant]);
              const s = new PaymentReminders(
                client,
                async () => {
                  await bothCame();
                  return { name: 'test', send };
                },
                clock,
              );
              return () => s.dispatch(actor, id, key());
            }),
          ).then((all) => all.map((dispatch) => dispatch())),
        );
        expect(sent.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected']);
        const refused = sent.find((one) => one.status === 'rejected')!;
        // The first one is through already, or still on its way.
        expect(['REMINDER_ALREADY_DISPATCHED', 'UNRESOLVED_DISPATCH']).toContain(
          refused.reason.code,
        );
        expect(send).toHaveBeenCalledTimes(1);
      } finally {
        await Promise.all(clients.map((client) => client.$disconnect()));
      }
    });

    it('waits for one that is still on its way, and gives it up after a minute', async () => {
      const { lease, tenant, second } = await fixture();
      const s = service();
      const id = await reviewed(s, lease.id, [tenant, second]);
      const { attempts } = await s.dispatch(actor, id, key());
      // As if the server had stopped while the first one was sent.
      const [going, waiting] = attempts;
      await db.paymentReminderAttempt.update({
        where: { id: going.id },
        data: { status: 'SENDING', startedAt: now },
      });
      await db.paymentReminderAttempt.update({
        where: { id: waiting.id },
        data: { status: 'READY', startedAt: null },
      });
      const states = async () => {
        const rows = await db.paymentReminderAttempt.findMany({ where: { previewId: id } });
        return [going, waiting].map((one) => {
          const { status, errorCode } = rows.find((row) => row.id === one.id)!;
          return [status, errorCode];
        });
      };
      const again = async (at: PaymentReminders, to: typeof going, anyway = false) =>
        at.dispatch(actor, await reviewed(at, lease.id, [{ id: to.tenantId }]), key(), anyway);
      for (const at of [s, later(60_000)])
        for (const to of [going, waiting])
          await expect(again(at, to, true)).rejects.toMatchObject({
            code: 'UNRESOLVED_DISPATCH',
            status: 409,
          });
      expect(await states()).toEqual([
        ['SENDING', null],
        ['READY', null],
      ]);

      const then = later(60_001);
      // The one that was on its way may have arrived. The other one never left.
      await expect(again(then, going)).rejects.toMatchObject({
        code: 'REMINDER_UNCONFIRMED',
        status: 409,
      });
      expect(await states()).toEqual([
        ['UNCERTAIN', 'INTERRUPTED_ATTEMPT'],
        ['CANCELLED', 'INTERRUPTED_ATTEMPT'],
      ]);
      expect((await again(then, waiting)).attempts).toMatchObject([{ status: 'MOCK_RECORDED' }]);
    });

    it('leaves those alone whose turn is still to come', async () => {
      const { lease, tenant, second } = await fixture();
      const s = service();
      const id = await reviewed(s, lease.id, [tenant, second]);
      const { attempts } = await s.dispatch(actor, id, key());
      // It has only just begun.
      await db.paymentReminderAttempt.updateMany({
        where: { previewId: id },
        data: { status: 'READY', startedAt: null },
      });
      const [begun] = await later(60_000).history(actor, lease.id);
      expect(begun.attempts.map(({ status }) => status)).toEqual(['READY', 'READY']);
      // It began five minutes ago, and is at the last but one.
      await db.paymentReminderPreview.update({
        where: { id },
        data: { dispatchedAt: new Date(now.getTime() - 5 * 60_000) },
      });
      await db.paymentReminderAttempt.update({
        where: { id: attempts[0].id },
        data: { status: 'ACCEPTED', startedAt: new Date(now.getTime() - 10_000) },
      });
      await db.paymentReminderAttempt.update({
        where: { id: attempts[1].id },
        data: { status: 'READY', startedAt: null },
      });
      const [{ attempts: seen }] = await s.history(actor, lease.id);
      expect(seen.map(({ status }) => status).sort()).toEqual(['ACCEPTED', 'READY']);
      // Neither does anybody who looks at another lease.
      const other = await fixture();
      await db.paymentReminderAttempt.update({
        where: { id: attempts[0].id },
        data: { status: 'SENDING', startedAt: new Date(now.getTime() - 5 * 60_000) },
      });
      await s.history(actor, other.lease.id);
      const rows = await db.paymentReminderAttempt.findMany({ where: { previewId: id } });
      expect(rows.map(({ status }) => status).sort()).toEqual(['READY', 'SENDING']);
    });

    it('cannot turn a reviewed sandbox preview into a live send after transport configuration changes', async () => {
      const { lease, tenant } = await fixture();
      let transport: ReminderTransport = mock();
      const s = new PaymentReminders(db, async () => transport, clock);
      const p = await s.preview(actor, lease.id, 'EMAIL', {
        recipients: [{ tenantId: tenant.id, subject: 'Synthetic test', body: 'Sandbox test only' }],
      });
      expect(p.snapshot).toMatchObject({ transport: 'mock' });
      const send = vi.fn(async () => ({ status: 'ACCEPTED' as const }));
      transport = { name: 'smtp', send };
      await expect(s.dispatch(actor, p.id, key())).rejects.toMatchObject({ code: 'STALE_PREVIEW' });
      expect(send).not.toHaveBeenCalled();
      expect(await db.paymentReminderAttempt.count({ where: { previewId: p.id } })).toBe(0);
    });

    it('lets a helper who keeps the books send what they looked at, for as long as they do', async () => {
      const { lease } = await fixture();
      const { id } = await db.user.create({
        data: {
          organizationId: org,
          name: 'Synthetic Helper',
          email: 'helper@example.invalid',
          role: 'HELPER',
          areas: ['MONEY'],
        },
      });
      const work = (areas: ReminderActor['areas']) =>
        db.user.update({ where: { id }, data: { areas } });
      const helper: ReminderActor = { ...actor, subjectId: id, role: 'HELPER', areas: ['MONEY'] };
      const transport = mock();
      const s = service(transport);
      const refused = { code: 'MANAGER_REQUIRED', status: 403 };
      // Neither with other work, nor with what an old session still says.
      const repairs = { ...helper, areas: ['REPAIRS' as const] };
      await expect(s.preview(repairs, lease.id, 'EMAIL')).rejects.toMatchObject(refused);
      await work(['REPAIRS', 'LEASING']);
      await expect(s.preview(helper, lease.id, 'EMAIL')).rejects.toMatchObject(refused);
      await expect(s.history(helper, lease.id)).rejects.toMatchObject(refused);
      await work(['MONEY']);

      const preview = await s.preview(helper, lease.id, 'EMAIL');
      expect(preview.managerId).toBe(id);
      // What somebody else looked at is theirs to send.
      await expect(s.dispatch(actor, preview.id, key())).rejects.toMatchObject({
        code: 'PREVIEW_NOT_FOUND',
      });
      await work(['LEASING']);
      await expect(s.dispatch(helper, preview.id, key())).rejects.toMatchObject(refused);
      expect(transport.send).not.toHaveBeenCalled();
      // Nothing has been sent yet, only looked at.
      expect(await s.history(actor, lease.id)).toEqual([]);
      await work(['MONEY']);
      const { attempts } = await s.dispatch(helper, preview.id, key());
      expect(attempts.map(({ status }) => status)).toEqual(['MOCK_RECORDED', 'MOCK_RECORDED']);
      expect(await s.history(helper, lease.id)).toHaveLength(1);
      expect(await s.history(actor, lease.id)).toHaveLength(1);
    });

    it('enforces manager-only access and organization isolation for every operation', async () => {
      const { lease } = await fixture();
      const s = service();
      for (const role of ['TENANT', 'OWNER', 'ADMIN'] as const)
        await expect(s.preview({ ...actor, role }, lease.id, 'EMAIL')).rejects.toMatchObject({
          code: 'MANAGER_REQUIRED',
        });
      const outsider = await db.user.create({
        data: {
          organizationId: other,
          name: 'Other Manager',
          email: 'other@example.invalid',
          role: 'MANAGER',
        },
      });
      const foreign = { ...actor, subjectId: outsider.id, organizationId: other };
      await expect(s.preview(foreign, lease.id, 'EMAIL')).rejects.toMatchObject({
        code: 'LEASE_NOT_FOUND',
      });
      await expect(s.history(foreign, lease.id)).rejects.toMatchObject({ code: 'LEASE_NOT_FOUND' });
      const preview = await s.preview(actor, lease.id, 'EMAIL');
      await expect(s.dispatch(foreign, preview.id, key())).rejects.toMatchObject({
        code: 'PREVIEW_NOT_FOUND',
      });
      await expect(s.reconcile(foreign, 'missing')).rejects.toMatchObject({
        code: 'ATTEMPT_NOT_FOUND',
      });
    });

    it('enforces channel preferences, existing user email opt-out and strict contact validation', async () => {
      const { lease, tenant, second } = await fixture();
      const user = await db.user.create({
        data: {
          organizationId: org,
          name: 'Opted out',
          email: `${key()}@example.invalid`,
          role: 'TENANT',
          emailNotificationsEnabled: false,
        },
      });
      await db.tenant.update({
        where: { id: tenant.id },
        data: { userId: user.id, smsRemindersEnabled: false },
      });
      const s = service();
      expect((await s.preview(actor, lease.id, 'EMAIL')).snapshot).toMatchObject({
        recipients: [{ tenantId: second.id }],
        excluded: [{ tenantId: tenant.id, reason: 'OPTED_OUT' }],
      });
      expect((await s.preview(actor, lease.id, 'SMS')).snapshot).toMatchObject({
        recipients: [{ tenantId: second.id }],
        excluded: [{ tenantId: tenant.id, reason: 'OPTED_OUT' }],
      });
      await db.tenant.update({
        where: { id: second.id },
        data: { phone: '555-0007', email: 'bad\r\nBcc: someone' },
      });
      await expect(s.preview(actor, lease.id, 'SMS')).rejects.toMatchObject({
        code: 'NO_ELIGIBLE_RECIPIENTS',
      });
      await expect(s.preview(actor, lease.id, 'EMAIL')).rejects.toMatchObject({
        code: 'NO_ELIGIBLE_RECIPIENTS',
      });
    });

    it.each(['payment', 'contact', 'optout', 'membership', 'expired'] as const)(
      'rejects a stale %s preview before sending',
      async (change) => {
        const { lease, tenant } = await fixture();
        const transport = mock();
        const s = service(transport);
        const preview = await s.preview(actor, lease.id, 'EMAIL');
        if (change === 'payment')
          await db.payment.create({
            data: { organizationId: org, leaseId: lease.id, amount: '50', status: 'SUCCEEDED' },
          });
        if (change === 'contact')
          await db.tenant.update({
            where: { id: tenant.id },
            data: { email: `${key()}@example.invalid` },
          });
        if (change === 'optout')
          await db.tenant.update({
            where: { id: tenant.id },
            data: { emailRemindersEnabled: false },
          });
        if (change === 'membership')
          await db.leaseTenant.delete({
            where: { leaseId_tenantId: { leaseId: lease.id, tenantId: tenant.id } },
          });
        if (change === 'expired')
          await db.paymentReminderPreview.update({
            where: { id: preview.id },
            data: { expiresAt: new Date('2026-10-20') },
          });
        await expect(s.dispatch(actor, preview.id, key())).rejects.toMatchObject({
          code: 'STALE_PREVIEW',
        });
        expect(transport.send).not.toHaveBeenCalled();
      },
    );

    it('claims each recipient once under concurrent/repeated requests and keeps history after restart', async () => {
      const { lease } = await fixture();
      const transport = mock();
      const s = service(transport);
      const preview = await s.preview(actor, lease.id, 'EMAIL');
      const idempotencyKey = key();
      await Promise.all(
        Array.from({ length: 6 }, () => s.dispatch(actor, preview.id, idempotencyKey)),
      );
      expect(transport.send).toHaveBeenCalledTimes(2);
      const restartedClient = connect();
      try {
        const restarted = service(transport, restartedClient);
        const [history] = await restarted.history(actor, lease.id);
        expect(history.attempts).toHaveLength(2);
        expect(
          history.attempts.every(
            (a) => a.status === 'MOCK_RECORDED' && !a.deliveredAt && !a.acceptedAt,
          ),
        ).toBe(true);
        await restarted.dispatch(actor, preview.id, idempotencyKey);
        expect(transport.send).toHaveBeenCalledTimes(2);
      } finally {
        await restartedClient.$disconnect();
      }
      const another = await fixture();
      const otherPreview = await s.preview(actor, another.lease.id, 'EMAIL');
      await expect(s.dispatch(actor, otherPreview.id, idempotencyKey)).rejects.toMatchObject({
        code: 'IDEMPOTENCY_KEY_REUSED',
      });
    });

    it.each(['FAILED', 'UNCERTAIN'] as const)(
      'never resends %s attempts by itself, and lets a new one follow',
      async (status) => {
        const { lease } = await fixture();
        const send = vi.fn(async () => ({ status, errorCode: 'SYNTHETIC_FAILURE' }));
        const transport = { name: 'test', send };
        const s = service(transport);
        const preview = await s.preview(actor, lease.id, 'EMAIL');
        const idempotencyKey = key();
        const result = await s.dispatch(actor, preview.id, idempotencyKey);
        expect(result.attempts.every((a) => a.status === status && !a.deliveredAt)).toBe(true);
        await s.dispatch(actor, preview.id, idempotencyKey, true);
        expect(send).toHaveBeenCalledTimes(2);
        const next = await s.preview(actor, lease.id, 'EMAIL');
        if (status === 'UNCERTAIN') {
          await expect(s.reconcile(actor, result.attempts[0].id)).rejects.toMatchObject({
            code: 'MANUAL_RECONCILIATION_REQUIRED',
          });
          await expect(s.dispatch(actor, next.id, key())).rejects.toMatchObject({
            code: 'REMINDER_UNCONFIRMED',
            status: 409,
          });
        } else expect((await s.reconcile(actor, result.attempts[0].id)).status).toBe('FAILED');
        // One that failed is no reason to ask.
        await s.dispatch(actor, next.id, key(), status === 'UNCERTAIN');
        expect(send).toHaveBeenCalledTimes(4);
        const tomorrow = later(24 * HOUR, transport);
        const another = await tomorrow.preview(actor, lease.id, 'EMAIL');
        await tomorrow.dispatch(actor, another.id, key());
        expect(send).toHaveBeenCalledTimes(6);
      },
    );

    it('includes ended arrears, rejects fully paid balances and fails closed without reserving when unconfigured', async () => {
      const { lease } = await fixture();
      await db.lease.update({ where: { id: lease.id }, data: { status: 'ENDED' } });
      const s = service();
      const p = await s.preview(actor, lease.id, 'EMAIL');
      const unavailable = new PaymentReminders(
        db,
        async () => {
          throw new Error('unconfigured');
        },
        clock,
      );
      await expect(unavailable.dispatch(actor, p.id, key())).rejects.toThrow('unconfigured');
      expect(await db.paymentReminderAttempt.count({ where: { previewId: p.id } })).toBe(0);
      await db.payment.create({
        data: { organizationId: org, leaseId: lease.id, amount: '850', status: 'SUCCEEDED' },
      });
      await expect(s.preview(actor, lease.id, 'EMAIL')).rejects.toMatchObject({
        code: 'NOT_OVERDUE',
      });
    });

    it('resumes only READY attempts after a crash and cancels them if the provider changed', async () => {
      const { lease, tenant } = await fixture();
      const p = await service().preview(actor, lease.id, 'EMAIL');
      const idempotencyKey = key();
      await db.paymentReminderPreview.update({
        where: { id: p.id },
        data: {
          dispatchedAt: now,
          idempotencyKey,
          attempts: {
            create: {
              tenantId: tenant.id,
              recipient: tenant.email!,
              subject: 'Synthetic',
              body: 'Synthetic',
              provider: 'mock',
            },
          },
        },
      });
      const send = vi.fn(async () => ({ status: 'ACCEPTED' as const }));
      const s = service({ name: 'smtp', send });
      const result = await s.dispatch(actor, p.id, idempotencyKey);
      expect(result.attempts[0].status).toBe('CANCELLED');
      expect(send).not.toHaveBeenCalled();
    });

    it('reconciles acceptance to delivery, preserves terminal observations, and marks orphaned SENDING uncertain', async () => {
      const { lease } = await fixture();
      const s = service({
        name: 'test',
        send: async (m) => ({ status: 'ACCEPTED', providerId: m.id }),
        reconcile: async (id) => ({ status: 'DELIVERED', providerId: id }),
      });
      const preview = await s.preview(actor, lease.id, 'SMS');
      const result = await s.dispatch(actor, preview.id, key());
      const attempt = result.attempts[0];
      expect(attempt.status).toBe('ACCEPTED');
      expect(attempt.deliveredAt).toBeNull();
      expect((await s.reconcile(actor, attempt.id)).status).toBe('DELIVERED');
      await s.applyResult(attempt.id, { status: 'ACCEPTED' });
      expect(
        (await db.paymentReminderAttempt.findUniqueOrThrow({ where: { id: attempt.id } })).status,
      ).toBe('DELIVERED');
      await db.paymentReminderAttempt.update({
        where: { id: result.attempts[1].id },
        data: { status: 'SENDING', startedAt: new Date('2026-10-21T11:00:00Z') },
      });
      expect(
        (await s.history(actor, lease.id))[0].attempts.some((a) => a.status === 'UNCERTAIN'),
      ).toBe(true);
    });
  },
);
