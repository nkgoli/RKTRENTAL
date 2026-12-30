import type { Prisma, ChargeKind, MaintenancePriority, MaintenanceStatus } from '@prisma/client';
import { hashPassword } from '../../src/lib/auth/password';
import { connect } from '../../src/lib/db/connect';
import {
  centsToDecimal, computeBalance, monthKey, monthStart, addMonths, rentDueDate,
  rentKey, type LedgerCharge, type LedgerPayment,
} from '../../src/lib/ledger/core';
import { daysDue, nextDue } from '../../src/lib/expenses/repeating';
import { assessLateFee } from '../../src/lib/ledger/late-fees';
import { planSetupCharges, type SetupFees } from '../../src/lib/ledger/lease-setup';
import { feesFromDraft } from '../../src/lib/lease-create/fees';
import { asJson, storedTerms } from '../../src/lib/lease-create/lease-terms';
import {
  chooseTemplates, createTemplate, ensureStandardTemplate, getTemplate,
} from '../../src/lib/lease-create/template-service';
import { STEP } from '../../src/lib/lease-create/types';
import { validateReview } from '../../src/lib/lease-create/validation';
import { PHOTO_WIDTHS, slugOf } from '../../src/lib/listings/core';
import { photoKey } from '../../src/lib/listings/photos';
import { createStorageAdapter } from '../../src/lib/storage/config';
import { photoLimits } from '../../src/lib/storage/photo-limits';
import { webPictures, type WebPicture } from '../../src/lib/storage/pictures';
import { letterKey, sendLetter } from '../../src/lib/screening/decline';
import { picturePng, type SceneName } from './image';
import { planApplications } from './applications';
import { assertDemoTarget } from './guard';
import { demoDraft, type Held } from './leases';
import { planListing } from './listings';
import { fillCompany } from './company';
import { fillCondition, planConditions } from './condition';
import { fillDeposit, planDeposits } from './deposits';
import { keptChannel } from './mail';
import { homeKind, HUES, hueOf, type Hue } from './looks';
import { fillMessages, planMessages } from './messages';
import { planNext } from './next';
import { fillRules, planRules } from './rules';
import {
  assertNoLeaseOverlap, company, listedRent, pickInt, planPortfolio, prng, properties,
  propertyId,
} from './plan';

const organizationId = 'seed-rocket-rental';
const day = (date: Date, offset: number) => new Date(date.getTime() + offset * 86_400_000);
const cents = (amount: number) => centsToDecimal(amount);
const now = new Date();

const rawSeed = process.argv.find((arg) => arg.startsWith('--seed='))?.slice(7)
  ?? (process.argv.indexOf('--seed') >= 0 ? process.argv[process.argv.indexOf('--seed') + 1] : '42');
const seed = Number(rawSeed);
if (!Number.isSafeInteger(seed) || seed < 0) throw new Error('--seed must be a non-negative integer.');
assertDemoTarget(process.env.NODE_ENV, process.env.DATABASE_URL, process.argv.includes('--force-demo'));

const prisma = connect();

async function resetDatabase() {
  const rows = await prisma.$queryRawUnsafe<{ tablename: string }[]>(
    "SELECT tablename FROM pg_tables WHERE schemaname = current_schema() AND tablename <> '_prisma_migrations' ORDER BY tablename",
  );
  if (rows.length) {
    const names = rows.map((row) => `"${row.tablename.replaceAll('"', '""')}"`).join(', ');
    await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${names} RESTART IDENTITY CASCADE`);
  }
}

async function createManyInChunks<T>(rows: T[], write: (chunk: T[]) => Promise<unknown>, size = 1000) {
  for (let i = 0; i < rows.length; i += size) await write(rows.slice(i, i + size));
}

async function seedDatabase() {
  const started = performance.now();
  const plan = planNext(planPortfolio(seed, now));
  assertNoLeaseOverlap(plan.leases);
  const random = prng(seed ^ 0x5f3759df);
  await resetDatabase();
  await prisma.organization.create({ data: { id: organizationId, name: company,
    listingSlug: slugOf(company), minIncomeTimes: 3, minCreditScore: 650 } });
  await prisma.user.createMany({ data: [
    { id: 'seed-jordan-mills', organizationId, name: 'Jordan Mills', email: 'jordan.mills@example.com', phone: '(512) 555-0100', role: 'MANAGER', passwordHash: await hashPassword('JordanDemo#2026') },
    { id: 'seed-robin-hale', organizationId, name: 'Robin Hale', email: 'robin.hale@example.com', phone: '(512) 555-0101', role: 'HELPER', areas: ['REPAIRS'], passwordHash: await hashPassword('RobinDemo#2026') },
    { id: 'seed-harbor-owner', organizationId, name: 'Demo Holdings LLC', email: 'owner@example.com', role: 'OWNER' },
  ] });

  const boughtOn = (index: number) => new Date(Date.UTC(now.getUTCFullYear() - 5 - index % 4, index % 12, 1));
  const priceOf = (count: number, index: number) => 400_000 + count * 190_000 + index * 35_000;
  const borrowed = (count: number) => 167_000 + count * 49_000;
  const propertyRows: Prisma.PropertyCreateManyInput[] = properties.map((property, index) => ({
    id: propertyId(property.slug), organizationId, ownerId: 'seed-harbor-owner',
    name: property.name, type: property.type, street: property.street, city: 'Austin', state: 'TX',
    postalCode: property.postalCode, yearBuilt: property.yearBuilt,
    hasSharedLaundry: property.hasSharedLaundry, isFloodZone: property.isFloodZone,
    purchasePrice: priceOf(property.count, index),
    downPayment: priceOf(property.count, index) - borrowed(property.count),
    loanAmount: borrowed(property.count),
    buildingValue: 320_000 + property.count * 152_000,
    rentedSince: boughtOn(index),
  }));
  await prisma.property.createMany({ data: propertyRows });
  await prisma.mortgage.createMany({ data: properties.map((property, index) => ({
    id: `seed-mortgage-${property.slug}`, organizationId, propertyId: propertyId(property.slug),
    lender: ['Lone Oak Bank', 'Harbor Mutual', 'Bluebonnet Credit Union'][index % 3],
    monthlyPayment: 800 + property.count * 235,
    // Thirty years at 4%.
    loanAmount: borrowed(property.count),
    interestRate: 4,
    firstPaymentOn: boughtOn(index),
  })) });
  // Every fourth of them only has its price. The others gain about 3% a year.
  await prisma.propertyValue.createMany({ data: properties.flatMap((property, index) => index % 4 === 3 ? [] : [-25, -13, -1].map((offset, turn) => {
    const valuedOn = monthStart(addMonths(plan.currentMonth, offset));
    const years = (valuedOn.getTime() - boughtOn(index).getTime()) / (365.25 * 86_400_000);
    return { id: `demo-value-${property.slug}-${turn + 1}`, organizationId, propertyId: propertyId(property.slug), valuedOn,
      amount: Math.round(priceOf(property.count, index) * (1 + 0.03 * years) / 5_000) * 5_000,
      source: turn === 2 ? 'Appraisal' : 'Own estimate' };
  })) });
  // The general lease, and one written for the demo homes' own state that every lease uses.
  await ensureStandardTemplate(organizationId, prisma);
  const { id: templateId } = await createTemplate(organizationId, { kind: 'state', state: 'TX' }, 'Jordan Mills', prisma);
  await createTemplate(organizationId, { kind: 'state', state: 'CA' }, 'Jordan Mills', prisma);
  await chooseTemplates(organizationId, Object.fromEntries(propertyRows.map((row) => [row.id!, templateId])), prisma);
  await prisma.leaseTemplate.updateMany({ where: { organizationId }, data: { createdAt: new Date('2021-01-01T00:00:00.000Z') } });
  const template = (await getTemplate(organizationId, templateId, prisma))!;

  const homes = plan.units.map((unit) => {
    const property = properties.find((candidate) => candidate.slug === unit.propertySlug)!;
    const current = plan.leases.some((lease) => lease.unitId === unit.id && lease.status === 'ACTIVE' && lease.startDate <= now);
    const rent = listedRent(unit);
    return {
      id: unit.id, organizationId, propertyId: propertyId(property.slug), number: unit.number,
      isImplicit: property.type === 'SINGLE_UNIT', status: current ? 'OCCUPIED' as const : 'VACANT' as const,
      bedrooms: property.type === 'SINGLE_UNIT' ? 3 : 1 + unit.index % 3,
      bathrooms: property.type === 'SINGLE_UNIT' ? 2 : unit.index % 3 === 0 ? 2 : 1,
      squareFeet: property.type === 'SINGLE_UNIT' ? 1450 : 650 + unit.index % 5 * 130,
      listedRent: rent, marketRent: rent + 85, floor: property.type === 'SINGLE_UNIT' ? 1 : Math.floor(unit.index / 4) + 1,
      amenities: property.type === 'SINGLE_UNIT' ? ['Driveway parking', 'In-unit laundry'] : property.hasSharedLaundry ? ['Shared laundry', 'Assigned parking'] : ['In-unit laundry', 'Assigned parking'],
      hasBalconyPatio: property.type === 'SINGLE_UNIT' || unit.index % 3 === 0,
    };
  });
  await prisma.unit.createMany({ data: homes });
  await createManyInChunks(plan.tenants.map((tenant) => ({ organizationId, ...tenant })),
    (data) => prisma.tenant.createMany({ data }));

  // A tenant-portal login for the demo: the first tenant with a lease running today.
  const portalLease = plan.leases.find((lease) => lease.status === 'ACTIVE' && lease.startDate <= now);
  const portalTenant = portalLease && plan.tenants.find((tenant) => tenant.id === portalLease.tenantId);
  if (portalTenant) {
    await prisma.user.create({ data: { id: 'seed-tenant-portal', organizationId, name: portalTenant.name,
      email: portalTenant.email, role: 'TENANT', passwordHash: await hashPassword('TenantDemo#2026') } });
    await prisma.tenant.update({ where: { id: portalTenant.id }, data: { userId: 'seed-tenant-portal' } });
  }
  const { messages, logins } = planMessages(plan, now);
  const passwordHash = await hashPassword('TenantDemo#2026');
  for (const { id, name, email } of plan.tenants.filter((tenant) => logins.includes(tenant.id))) {
    const userId = `seed-login-${id}`;
    await prisma.user.create({ data: { id: userId, organizationId, name, email, role: 'TENANT', passwordHash } });
    await prisma.tenant.update({ where: { id }, data: { userId } });
  }

  const leaseRows: Prisma.LeaseCreateManyInput[] = [];
  const membershipRows: Prisma.LeaseTenantCreateManyInput[] = [];
  const draftRows: Prisma.LeaseDraftCreateManyInput[] = [];
  const setupFees = new Map<string, SetupFees>();
  // Leases are written twelve days before they start. Those that start later were in the last days.
  const writtenAt = new Map(plan.leases.map(({ id, startDate }, index) => {
    const planned = day(startDate, -12);
    return [id, planned < now ? planned : day(now, -2 - index % 9)];
  }));
  // Those that start later and are signed already were signed yesterday at the latest.
  const signedAt = ({ startDate }: { startDate: Date }) =>
    new Date(Math.min(day(startDate, -7).getTime(), day(now, -1).getTime()));
  // The lease before this one in the same home: its deposits stay held through a renewal.
  const before = new Map<string, { leaseId: string; held: Held }>();
  for (const lease of plan.leases) {
    const unit = plan.units.find((candidate) => candidate.id === lease.unitId)!;
    const property = properties.find((candidate) => candidate.slug === unit.propertySlug)!;
    const last = lease.renewal ? before.get(lease.unitId) : undefined;
    const draft = demoDraft({ lease, unit, property, template, held: last?.held,
      tenantName: plan.tenants.find((tenant) => tenant.id === lease.tenantId)!.name });
    const [problem] = Object.values(validateReview(draft, { isRenewal: Boolean(last) }));
    if (problem) throw new Error(`${lease.id}: ${problem}`);
    const depositCents = Math.round(Number(draft.deposit) * 100);
    const petDepositCents = draft.petDepositEnabled ? Math.round(Number(draft.petDeposit) * 100) : 0;
    before.set(lease.unitId, { leaseId: lease.id, held: { depositCents, petDepositCents } });
    setupFees.set(lease.id, feesFromDraft(draft));
    leaseRows.push({
      id: lease.id, organizationId, unitId: lease.unitId, startDate: lease.startDate, endDate: lease.endDate,
      monthlyRent: cents(lease.rentCents), deposit: cents(depositCents), lateFee: '75.00', graceDays: 5,
      rentDueDay: draft.rentDueDay, moveInFee: draft.moveInFeeEnabled ? '150.00' : '0.00',
      petDeposit: cents(petDepositCents), prorateFirstMonth: false, prorateLastMonth: false, status: lease.status,
      eSignStatus: lease.status === 'DRAFT' ? 'NOT_SENT' : 'SIGNED',
      signedAt: lease.status === 'DRAFT' ? null : signedAt(lease),
      ...(plan.leaving.has(lease.id) ? { moveOutDate: lease.endDate,
        noticeGivenAt: new Date(Math.min(day(lease.endDate, -60).getTime(), day(now, -5).getTime())) } : {}),
      templateId: template.id, templateVersion: template.version,
      termsSnapshot: asJson(storedTerms(draft)),
      createdAt: writtenAt.get(lease.id),
    });
    membershipRows.push({ organizationId, leaseId: lease.id, tenantId: lease.tenantId, isPrimary: true });
    if (lease.status !== 'ENDED')
      draftRows.push({ organizationId, leaseId: lease.id, step: STEP.review, furthestStep: STEP.review,
        data: asJson({ draft, renewId: last?.leaseId ?? null }) });
  }
  // Each lease carries its whole wording, so they go in smaller groups.
  await createManyInChunks(leaseRows, (data) => prisma.lease.createMany({ data }), 50);
  await createManyInChunks(draftRows, (data) => prisma.leaseDraft.createMany({ data }), 50);
  await createManyInChunks(membershipRows, (data) => prisma.leaseTenant.createMany({ data }));
  await createManyInChunks(plan.leases.flatMap((lease): Prisma.LeaseEventCreateManyInput[] => [
    { id: `demo-event-${lease.id}-created`, organizationId, leaseId: lease.id,
      kind: 'CREATED', message: lease.status === 'DRAFT' ? 'Saved as draft' : 'Drafted from the lease template',
      actorName: 'Jordan Mills', createdAt: writtenAt.get(lease.id) },
    ...(lease.renewal && lease.status !== 'DRAFT' ? [{ id: `demo-event-${lease.id}-renewed`, organizationId,
      leaseId: lease.id, kind: 'RENEWED' as const, message: 'Renewal signed with a rent increase',
      actorName: 'Jordan Mills', createdAt: signedAt(lease) }] : []),
  ]), (data) => prisma.leaseEvent.createMany({ data }));
  await prisma.renewalOffer.createMany({ data: plan.offers.map(({ leaseId, rentCents, endDate, agreed }) => ({
    id: `demo-offer-${leaseId}`, organizationId, leaseId, monthlyRent: cents(rentCents), endDate,
    sentAt: day(now, -4), sentById: 'seed-jordan-mills',
    ...(agreed ? { answer: 'AGREED' as const, answeredAt: day(now, -1), answeredById: 'seed-jordan-mills' } : {}),
  })) });

  const charges: Prisma.ChargeCreateManyInput[] = [];
  const payments: Prisma.PaymentCreateManyInput[] = [];
  const refunds: string[] = [];
  for (const lease of plan.leases) {
    if (lease.status === 'DRAFT') continue;
    const storedLease = leaseRows.find((row) => row.id === lease.id)!;
    const fees = setupFees.get(lease.id)!;
    const setup = planSetupCharges({ leaseId: lease.id, startDate: lease.startDate, endDate: lease.endDate, fees });
    const localCharges: LedgerCharge[] = [];
    const localPayments: LedgerPayment[] = [];
    for (const [index, charge] of setup.entries()) {
      const id = `demo-charge-${lease.id}-setup-${index}`;
      charges.push({ id, organizationId, leaseId: lease.id, kind: charge.kind as ChargeKind,
        amount: cents(charge.amountCents), dueDate: charge.dueDate, description: charge.description });
      localCharges.push({ id, leaseId: lease.id, kind: charge.kind, amountCents: charge.amountCents,
        dueDate: charge.dueDate, description: charge.description });
    }
    // Signed, and still to come: what is due on its first day is not paid yet.
    if (lease.startDate > now) continue;
    if (setup.length) {
      const amountCents = setup.reduce((sum, charge) => sum + charge.amountCents, 0);
      const id = `demo-payment-${lease.id}-setup`;
      payments.push({ id, organizationId, leaseId: lease.id, amount: cents(amountCents), status: 'SUCCEEDED',
        providerReference: `manual:${lease.id}:setup`, paidAt: lease.startDate, createdAt: lease.startDate });
      localPayments.push({ id, leaseId: lease.id, amountCents, status: 'SUCCEEDED', paidAt: lease.startDate });
      if (lease.status === 'ENDED' && !lease.renewal && lease.cycle === 0 && fees.depositCents > 0) refunds.push(id);
    }
    for (let month = monthKey(lease.startDate); month <= monthKey(lease.endDate) && month <= monthKey(now); month = addMonths(month, 1)) {
      const dueDate = rentDueDate(month, storedLease.rentDueDay ?? 1);
      if (dueDate < lease.startDate || dueDate > lease.endDate || dueDate > now) continue;
      const chargeId = `demo-charge-${lease.id}-${month}`;
      const description = rentKey(lease.id, month);
      charges.push({ id: chargeId, organizationId, leaseId: lease.id, kind: 'RENT', amount: cents(lease.rentCents), dueDate, description });
      localCharges.push({ id: chargeId, leaseId: lease.id, kind: 'RENT', amountCents: lease.rentCents, dueDate, description });
      const cedarDemoPartial = lease.unitId === 'demo-unit-cedar-2' && month === monthKey(now);
      const draw = cedarDemoPartial ? 0.98 : random();
      const partial = draw >= 0.95;
      const late = draw >= 0.85;
      const returned = !partial && random() < 0.012;
      const paidAt = cedarDemoPartial ? day(dueDate, 8)
        : late ? day(dueDate, pickInt(random, 8, 16)) : day(dueDate, pickInt(random, 0, 3));
      if (paidAt > now) continue;
      let feeCents = 0;
      if (late) {
        const decision = assessLateFee({ id: lease.id, startDate: lease.startDate, endDate: lease.endDate,
          monthlyRentCents: lease.rentCents, lateFeeCents: 7500, graceDays: 5,
          rentDueDay: storedLease.rentDueDay ?? 1, steps: null, extras: [], status: 'ACTIVE', term: 'FIXED', state: 'TX' }, month,
        localCharges, localPayments, day(dueDate, 6));
        if (decision.eligible) {
          feeCents = decision.fee.amountCents;
          charges.push({ id: `demo-charge-${lease.id}-${month}-late`, organizationId, leaseId: lease.id,
            kind: 'LATE_FEE', amount: cents(feeCents), dueDate: decision.fee.dueDate,
            description: decision.fee.description });
          localCharges.push({ leaseId: lease.id, kind: 'LATE_FEE', amountCents: feeCents,
            dueDate: decision.fee.dueDate, description: decision.fee.description });
        }
      }
      // A check that the bank sent back, and that was made good for on that day.
      if (returned) payments.push({ id: `demo-payment-${lease.id}-${month}-returned`, organizationId,
        leaseId: lease.id, amount: cents(lease.rentCents), status: 'FAILED', paidWith: 'CHECK', returnedOn: paidAt,
        providerReference: `manual:${lease.id}:${month}:returned`, paidAt: dueDate, createdAt: dueDate });
      const paidCents = partial ? Math.round(lease.rentCents * 0.55) : lease.rentCents + feeCents;
      const id = `demo-payment-${lease.id}-${month}`;
      payments.push({ id, organizationId, leaseId: lease.id, amount: cents(paidCents), status: 'SUCCEEDED',
        providerReference: `manual:${lease.id}:${month}`, paidAt, createdAt: paidAt });
      localPayments.push({ id, leaseId: lease.id, amountCents: paidCents, status: 'SUCCEEDED', paidAt });
      // Most partial payments are completed later; keep a small set of real arrears.
      const catchUpAt = day(dueDate, 20);
      if (partial && catchUpAt <= now && random() < 0.85) {
        const remainder = lease.rentCents + feeCents - paidCents;
        const catchUpId = `demo-payment-${lease.id}-${month}-catch-up`;
        payments.push({ id: catchUpId, organizationId, leaseId: lease.id, amount: cents(remainder),
          status: 'SUCCEEDED', providerReference: `manual:${lease.id}:${month}:catch-up`,
          paidAt: catchUpAt, createdAt: catchUpAt });
        localPayments.push({ id: catchUpId, leaseId: lease.id, amountCents: remainder,
          status: 'SUCCEEDED', paidAt: catchUpAt });
      }
    }
    const balance = computeBalance(localCharges, localPayments);
    if (balance.chargedCents !== balance.paidCents + balance.outstandingCents) throw new Error(`Ledger mismatch: ${lease.id}`);
  }
  await createManyInChunks(charges, (data) => prisma.charge.createMany({ data }));
  await createManyInChunks(payments, (data) => prisma.payment.createMany({ data }));
  // A deposit that went back by check, written down the way a manager does it.
  const { recordRefund } = await import('../../src/lib/ledger/refunds-by-hand');
  for (const paymentId of refunds.slice(0, 8)) {
    const payment = await prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
    const lease = leaseRows.find((row) => row.id === payment.leaseId)!;
    const depositCents = Math.round(Number(lease.deposit) * 100);
    if (depositCents < Math.round(Number(payment.amount) * 100)) {
      await recordRefund(organizationId, { paymentId, key: 'move-out' }, { amountCents: depositCents,
        refundedOn: new Date(lease.endDate), paidWith: 'CHECK', checkNumber: null, note: null },
        { client: prisma, now });
      // The deposit went back at move-out, not when the demo was seeded.
      await prisma.payment.updateMany({
        where: { leaseId: payment.leaseId, status: 'REFUNDED', createdAt: { gte: now } },
        data: { createdAt: lease.endDate },
      });
    }
  }

  const applicationPlan = planApplications(seed, now, plan.units, plan.leases, plan.tenants, plan.steps);
  const { groups, applications, consents, reports } = applicationPlan;
  await createManyInChunks(groups.map((group) => ({ id: group.id, organizationId, unitId: group.unitId,
    status: group.status, archivedAt: group.archivedAt, createdAt: group.at })),
    (data) => prisma.applicationGroup.createMany({ data }));
  await createManyInChunks(applications, (data) => prisma.application.createMany({ data }));
  await createManyInChunks(consents, (data) => prisma.screeningConsent.createMany({ data }));
  await createManyInChunks(reports, (data) => prisma.screeningReport.createMany({ data }));

  const vendors = [
    { id: 'demo-vendor-northstar', name: 'Northstar Repairs', trade: 'General repairs', phone: '(512) 555-0151', email: 'office@northstar.example' },
    { id: 'demo-vendor-brightline', name: 'Brightline HVAC', trade: 'Heating and cooling', phone: '(512) 555-0152', email: 'service@brightline.example' },
    { id: 'demo-vendor-keyline', name: 'Keyline Services', trade: 'Locks and doors', phone: '(512) 555-0153' },
  ];
  await prisma.vendor.createMany({ data: vendors.map((vendor) => ({ ...vendor, organizationId })) });
  // Each repair topic has a plain description and goes to the vendor whose trade fits it.
  const repairTopics: Record<string, { description: string; vendor: number }> = {
    'Kitchen sink leak': { description: 'Water drips from the trap under the kitchen sink.', vendor: 0 },
    'Air conditioner service': { description: 'The AC runs but the air from the vents is warm.', vendor: 1 },
    'Door lock repair': { description: 'The front door deadbolt sticks and is hard to turn.', vendor: 2 },
    'Bathroom tile repair': { description: 'Two tiles by the tub are loose and the grout is cracked.', vendor: 0 },
    'Smoke alarm replacement': { description: 'The hallway smoke alarm chirps even with a new battery.', vendor: 0 },
    'Window latch adjustment': { description: 'The bedroom window latch does not close fully.', vendor: 2 },
    'Laundry appliance repair': { description: 'The washer stops mid-cycle and leaves water in the drum.', vendor: 0 },
  };
  const topics = Object.keys(repairTopics);
  const statuses: MaintenanceStatus[] = ['NEW', 'ASSIGNED', 'IN_PROGRESS', 'DONE', 'CANCELLED'];
  const priorities: MaintenancePriority[] = ['LOW', 'NORMAL', 'HIGH', 'URGENT'];
  const maintenance: Prisma.MaintenanceRequestCreateManyInput[] = [];
  const photoRandom = prng(seed ^ 0x145ab921);
  const maintenancePhotoTargets: { requestId: string; leaseId: string; at: Date; title: string; count: number }[] = [];
  for (const unit of plan.units) {
    for (let year = 0; year < 5; year++) {
      const count = pickInt(random, 2, 6);
      for (let index = 0; index < count; index++) {
        const id = `demo-maintenance-${unit.id}-${year}-${index}`;
        const at = day(new Date(Date.UTC(now.getUTCFullYear() - 5 + year, now.getUTCMonth(), 1)), pickInt(random, 1, 330));
        const status = at < day(now, -75)
          ? (random() < 0.94 ? 'DONE' : 'CANCELLED')
          : statuses[pickInt(random, 0, statuses.length - 1)]!;
        pickInt(random, 0, vendors.length - 1); // keeps the seeded sequence stable
        const title = topics[pickInt(random, 0, topics.length - 1)]!;
        const vendor = vendors[repairTopics[title]!.vendor]!;
        const matchingLease = plan.leases.find((lease) => lease.unitId === unit.id &&
          lease.startDate <= at && lease.endDate >= at && lease.status !== 'DRAFT');
        const tenantId = matchingLease && photoRandom() < 0.35 ? matchingLease.tenantId : null;
        maintenance.push({ id, organizationId, propertyId: propertyId(unit.propertySlug), unitId: unit.id,
          title, description: repairTopics[title]!.description, tenantId,
          priority: priorities[pickInt(random, 0, priorities.length - 1)]!, status,
          vendorId: status === 'NEW' ? null : vendor.id, vendorName: status === 'NEW' ? null : vendor.name,
          createdAt: at, completedAt: status === 'DONE' ? day(at, 4) : null });
        if (photoRandom() < 0.5) {
          // Repair uploads use the lease target, as tenant uploads do. Unit photo limits
          // therefore count the unit gallery only, even across years of repair history.
          const leaseId = matchingLease?.id ?? plan.leases.find((lease) => lease.unitId === unit.id)!.id;
          maintenancePhotoTargets.push({ requestId: id, leaseId, at, title,
            count: pickInt(photoRandom, 1, 3) });
        }
      }
    }
  }
  await createManyInChunks(maintenance, (data) => prisma.maintenanceRequest.createMany({ data }));

  const expenses: Prisma.ExpenseCreateManyInput[] = [];
  const costOn = (month: string) => new Date(`${month}-15T00:00:00.000Z`);
  for (const property of properties) {
    // The insurance repeats by itself every month.
    const { id: repeatingCostId } = await prisma.repeatingCost.create({ data: {
      id: `demo-repeating-${property.slug}`, organizationId, propertyId: propertyId(property.slug),
      category: 'INSURANCE', amount: Math.round(property.baseRent * property.count * 0.09),
      vendor: 'Lone Oak Insurance', everyMonths: 1, startsOn: costOn(addMonths(plan.currentMonth, -60)),
      nextOn: costOn(addMonths(plan.currentMonth, costOn(plan.currentMonth) > now ? 0 : 1)) } });
    for (let month = addMonths(plan.currentMonth, -60); month <= plan.currentMonth; month = addMonths(month, 1)) {
      const date = costOn(month);
      if (date > now) continue;
      for (const [category, factor] of [['TAXES', 0.22], ['INSURANCE', 0.09], ['REPAIRS', 0.12], ['MANAGEMENT', 0.08]] as const) {
        expenses.push({ id: `demo-expense-${property.slug}-${month}-${category}`, organizationId,
          propertyId: propertyId(property.slug), category, amount: Math.round(property.baseRent * property.count * factor),
          occurredOn: date, ...(category === 'INSURANCE' ? { vendor: 'Lone Oak Insurance', repeatingCostId }
            : { description: 'Monthly operating expense' }) });
      }
    }
  }
  // A repair that is done was paid for, for the home it was in.
  const costRandom = prng(seed ^ 0x51c0a3d7);
  for (const { id, completedAt, title, vendorName, propertyId, unitId } of maintenance)
    if (completedAt)
      expenses.push({ id: id!.replace('maintenance', 'expense'), organizationId, propertyId, unitId,
        category: 'REPAIRS', amount: pickInt(costRandom, 45, 420), occurredOn: completedAt,
        vendor: vendorName, description: title });
  await createManyInChunks(expenses, (data) => prisma.expense.createMany({ data }));

  // What comes in besides the rent: the coins of a laundry room, and at one house a garage that is let to a neighbor.
  const incomeRandom = prng(seed ^ 0x2b7e1516);
  const otherIncome: Prisma.OtherIncomeCreateManyInput[] = [];
  for (const { slug, count } of properties.filter(({ hasSharedLaundry }) => hasSharedLaundry))
    for (let month = addMonths(plan.currentMonth, -60); month <= plan.currentMonth; month = addMonths(month, 1)) {
      const amount = count * pickInt(incomeRandom, 9, 14);
      if (costOn(month) <= now)
        otherIncome.push({ id: `demo-income-${slug}-${month}`, organizationId, propertyId: propertyId(slug),
          category: 'LAUNDRY', amount, receivedOn: costOn(month), description: 'Coins' });
    }
  const garage = { organizationId, propertyId: propertyId('oak'), category: 'STORAGE' as const, amount: 110,
    payer: 'Nadia Brandt', description: 'Garage' };
  const rhythm = { everyMonths: 1, startsOn: costOn(addMonths(plan.currentMonth, -14)), endsOn: null };
  const { id: repeatingIncomeId } = await prisma.repeatingIncome.create({
    data: { id: 'demo-returning-oak', ...garage, ...rhythm, nextOn: nextDue(rhythm, now) } });
  for (const receivedOn of daysDue(rhythm, rhythm.startsOn, now))
    otherIncome.push({ id: `demo-income-oak-${monthKey(receivedOn)}`, ...garage, receivedOn, repeatingIncomeId });
  await createManyInChunks(otherIncome, (data) => prisma.otherIncome.createMany({ data }));

  const storage = createStorageAdapter(process.env);
  const limits = photoLimits(process.env);
  if (limits.perProperty < 7 || limits.perUnit < 3)
    throw new Error('Demo galleries require photo limits of at least 7 per property and 3 per unit.');
  const photos: Prisma.DocumentCreateManyInput[] = [];
  const photoAttachments: Prisma.MaintenancePhotoCreateManyInput[] = [];
  const payloads: { key: string; scene: SceneName; hue: Hue }[] = [];
  const propertyViews: [string, SceneName | null][] = [
    ['Front exterior', null], ['Entryway', 'entry'], ['Living room', 'living'], ['Kitchen', 'kitchen'],
    ['Courtyard', 'garden'], ['Laundry room', 'laundry'], ['Parking', 'parking'],
  ];
  for (const [index, property] of properties.entries()) {
    const count = 4 + (index + seed) % 4;
    for (let image = 0; image < count; image++) {
      const id = `demo-property-photo-${property.slug}-${image}`;
      const key = `demo/${id}.png`;
      const [label, scene] = propertyViews[image]!;
      payloads.push({ key, hue: hueOf(propertyId(property.slug)),
        scene: scene ?? homeKind(plan.units.filter((unit) => unit.propertySlug === property.slug).length) });
      photos.push({ id, organizationId, propertyId: propertyId(property.slug), kind: 'PHOTO',
        name: `${property.slug}-${label.toLowerCase().replaceAll(' ', '-')}.png`, storageKey: key, sizeBytes: 0n,
        mimeType: 'image/png', isCover: image === 0, sortOrder: image,
        caption: label });
    }
  }
  for (const [index, unit] of plan.units.entries()) {
    const count = 1 + (index + seed) % 3;
    const views: [string, SceneName][] = [
      [`${unit.number} living room`, 'living'], ['Kitchen', 'kitchen'], ['Bedroom', 'bedroom'],
    ];
    for (let image = 0; image < count; image++) {
      const id = `demo-unit-photo-${index}-${image}`;
      const key = `demo/${id}.png`;
      const [label, scene] = views[image]!;
      payloads.push({ key, scene, hue: HUES[(seed + index + image * 2) % HUES.length]! });
      photos.push({ id, organizationId, unitId: unit.id, kind: 'PHOTO',
        name: `${unit.propertySlug}-${unit.number.replaceAll(' ', '-')}-${image + 1}.png`,
        storageKey: key, sizeBytes: 0n, mimeType: 'image/png', isCover: image === 0,
        sortOrder: image, caption: label });
    }
  }
  for (const target of maintenancePhotoTargets) {
    for (let image = 0; image < target.count; image++) {
      const id = `demo-maintenance-photo-${target.requestId}-${image}`;
      const key = `demo/${id}.png`;
      payloads.push({ key, scene: 'repair', hue: hueOf(`${target.title} ${image}`) });
      photos.push({ id, organizationId, leaseId: target.leaseId, kind: 'PHOTO',
        name: `${target.title.toLowerCase().replaceAll(' ', '-')}-${image + 1}.png`,
        storageKey: key, sizeBytes: 0n, mimeType: 'image/png', sortOrder: image,
        caption: target.title, createdAt: target.at });
      photoAttachments.push({ id: `demo-maintenance-attachment-${target.requestId}-${image}`, organizationId,
        maintenanceRequestId: target.requestId, documentId: id, storageKey: key,
        sizeBytes: 0n, mimeType: 'image/png', createdAt: target.at });
    }
  }
  const pictureBytes = new Map<string, Uint8Array>();
  const documentsByKey = new Map(photos.map((photo) => [photo.storageKey, photo]));
  const attachmentsByKey = new Map(photoAttachments.map((attachment) => [attachment.storageKey, attachment]));
  let nextPayload = 0;
  await Promise.all(Array.from({ length: 24 }, async () => {
    while (nextPayload < payloads.length) {
      const payload = payloads[nextPayload++]!;
      const cacheKey = `${payload.scene}:${payload.hue}`;
      let bytes = pictureBytes.get(cacheKey);
      if (!bytes) {
        bytes = picturePng(payload.scene, payload.hue);
        pictureBytes.set(cacheKey, bytes);
      }
      await storage.put(payload.key, bytes, 'image/png');
      documentsByKey.get(payload.key)!.sizeBytes = BigInt(bytes.byteLength);
      const attachment = attachmentsByKey.get(payload.key);
      if (attachment) attachment.sizeBytes = BigInt(bytes.byteLength);
    }
  }));
  await prisma.document.createMany({ data: photos });
  if (photoAttachments.length) await prisma.maintenancePhoto.createMany({ data: photoAttachments });

  // Every home that is free has a page for everybody: with its own photos, then those of the building.
  const free = homes.filter(({ status }) => status === 'VACANT');
  const copied = new Map<string, WebPicture[]>();
  const sceneOf = new Map(payloads.map(({ key, scene, hue }) => [key, `${scene}:${hue}`]));
  for (const [place, home] of free.entries()) {
    const { propertySlug, index } = plan.units.find(({ id }) => id === home.id)!;
    const { questions, ...listing } = planListing(
      { ...home, propertySlug, index, inBuilding: !home.isImplicit }, place, now);
    const own = photos.filter(({ unitId }) => unitId === home.id);
    const building = photos.filter((photo) => photo.propertyId === home.propertyId).slice(0, 4);
    // Not every page opens with a living room.
    const shown = place % 2 ? [...building.slice(0, 1), ...own, ...building.slice(1)] : [...own, ...building];
    const copies: Prisma.ListingPhotoCreateManyListingInput[] = [];
    for (const [position, { id: documentId, storageKey }] of shown.entries()) {
      const scene = sceneOf.get(storageKey)!;
      if (!copied.has(scene))
        copied.set(scene, (await webPictures(pictureBytes.get(scene)!, Object.values(PHOTO_WIDTHS)))!);
      const [large, small] = copied.get(scene)!;
      const id = `demo-listing-photo-${home.id}-${position}`;
      await storage.put(photoKey(organizationId, id, 'large'), large!.body, 'image/jpeg');
      await storage.put(photoKey(organizationId, id, 'small'), small!.body, 'image/jpeg');
      copies.push({ id, documentId: documentId!, position, width: large!.width, height: large!.height });
    }
    await prisma.listing.create({ data: { ...listing, id: `demo-listing-${home.id}`, organizationId, unitId: home.id,
      photos: { createMany: { data: copies } }, questions: { createMany: { data: questions } } } });
  }

  const manager = { organizationId, id: 'seed-jordan-mills', name: 'Jordan Mills', email: 'jordan.mills@example.com' };
  const conditions = planConditions(plan, now, hueOf);
  for (const condition of conditions) await fillCondition(condition, manager, { client: prisma, storage });
  const deposits = planDeposits(plan, now, hueOf);
  for (const deposit of deposits) await fillDeposit(deposit, manager, { client: prisma, storage });
  await fillCompany(manager, { client: prisma, storage });
  await fillMessages(messages, manager, { client: prisma, storage });
  // The home of the login that everybody has.
  const rules = planRules({ propertyId: propertyId('harbor'), leaseId: portalLease!.id }, now);
  await fillRules(rules, manager, { client: prisma, storage });
  // Whoever didn't get a home lately has been emailed about it.
  const channel = await keptChannel(organizationId, prisma);
  for (const { id, status, decidedAt } of applications) {
    if (status !== 'DECLINED' || decidedAt! < day(now, -90)) continue;
    await sendLetter({ ...manager, subjectId: manager.id }, id!, channel, { client: prisma });
    await prisma.emailDelivery.updateMany({ where: { organizationId, eventKey: letterKey(id!) },
      data: { sentAt: decidedAt!, finishedAt: decidedAt } });
  }

  const elapsed = Math.round(performance.now() - started);
  console.log(`Demo seed ${seed}: ${properties.length} properties, ${plan.units.length} units, ${plan.leases.length} leases, ${payments.length} payments, ${groups.length} application groups, ${applications.length} applicants, ${maintenance.length} maintenance requests, ${photos.length} photos, ${free.length} listings, ${conditions.length} condition reports, ${deposits.length} deposit statements, ${messages.length} messages, ${rules.length} house rules in ${elapsed} ms.`);
  console.log(`Pictures: ${photos.filter((photo) => photo.propertyId).length} property, ${photos.filter((photo) => photo.unitId).length} unit, ${photoAttachments.length} maintenance across ${maintenancePhotoTargets.length} requests (${Math.round(maintenancePhotoTargets.length / maintenance.length * 100)}%).`);
  console.log(`Charges: ${charges.length}; expenses: ${expenses.length}; other income: ${otherIncome.length}; partial deposit refunds: ${Math.min(refunds.length, 8)}.`);
  console.log('Property | Year | Leases | Charges | Payments | Groups | Applicants');
  const unitProperty = new Map(plan.units.map((unit) => [unit.id, unit.propertySlug]));
  const leaseProperty = new Map(plan.leases.map((lease) => [lease.id, unitProperty.get(lease.unitId)]));
  for (const property of properties) {
    const yearOf = (value: string | Date | null | undefined) => value == null ? undefined : new Date(value).getUTCFullYear();
    const years = new Set([
      ...plan.leases.filter((lease) => leaseProperty.get(lease.id) === property.slug).map((lease) => yearOf(lease.startDate)),
      ...charges.filter((charge) => leaseProperty.get(charge.leaseId) === property.slug).map((charge) => yearOf(charge.dueDate)),
      ...payments.filter((payment) => leaseProperty.get(payment.leaseId) === property.slug).map((payment) => yearOf(payment.paidAt ?? payment.createdAt)),
      ...groups.filter((group) => unitProperty.get(group.unitId) === property.slug).map((group) => yearOf(group.at)),
    ]);
    for (const year of [...years].filter((value): value is number => value !== undefined).sort()) {
      const inYear = (date: string | Date | null | undefined) => yearOf(date) === year;
      const leaseCount = plan.leases.filter((lease) => leaseProperty.get(lease.id) === property.slug && inYear(lease.startDate)).length;
      const chargeCount = charges.filter((charge) => leaseProperty.get(charge.leaseId) === property.slug && inYear(charge.dueDate)).length;
      const paymentCount = payments.filter((payment) => leaseProperty.get(payment.leaseId) === property.slug && inYear(payment.paidAt ?? payment.createdAt)).length;
      const groupCount = groups.filter((group) => unitProperty.get(group.unitId) === property.slug && inYear(group.at)).length;
      const applicantCount = applications.filter((application) => unitProperty.get(application.unitId) === property.slug && inYear(application.appliedAt)).length;
      console.log(`${property.name} | ${year} | ${leaseCount} | ${chargeCount} | ${paymentCount} | ${groupCount} | ${applicantCount}`);
    }
  }
}

seedDatabase().catch((error) => { console.error(error); process.exitCode = 1; }).finally(() => prisma.$disconnect());
