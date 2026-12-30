import { randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import sharp from 'sharp';
import { analysisService } from '@/lib/analysis/service';
import { withdrawApplication } from '@/lib/applications/change';
import { createInvitation, manageInvitation } from '@/lib/applications/invitations';
import { invitationLink } from '@/lib/applications/invitation-policy';
import type { Area } from '@/lib/auth/areas';
import type { AuthSession } from '@/lib/auth/session';
import type { Person } from '@/lib/auth/person';
import { sendStatement } from '@/lib/deposits/send';
import { readStatement, saveDeduction } from '@/lib/deposits/store';
import {
  sendLeaseForSignature,
  SIGNATURE_CONSENT_VERSION,
  submitLeaseSignature,
} from '@/lib/esign/service';
import { settle } from '@/lib/lease-create/draft-model';
import { saveLeaseDraft } from '@/lib/lease-create/drafts';
import { startingFees } from '@/lib/lease-create/fees';
import { newLeaseDraft } from '@/lib/lease-create/start';
import {
  archiveTemplate,
  createTemplate,
  publishTemplate,
  saveTemplateDraft,
} from '@/lib/lease-create/template-service';
import { bringInLease } from '@/lib/leases/bring-in';
import { addExtra } from '@/lib/leases/extras';
import { signedOnPaper } from '@/lib/leases/paper';
import { moveOut } from '@/lib/leases/people';
import { activateLease } from '@/lib/leases/service';
import { updateLeaseTerms } from '@/lib/leases/terms';
import { sendOffer } from '@/lib/leasing/offers';
import { chooseApplicant } from '@/lib/leasing/applicants';
import { addMonths, ensureRentCharges, leaseLedger, monthKey } from '@/lib/ledger';
import { setLateFees } from '@/lib/ledger/automatic-fees';
import { toCents } from '@/lib/ledger/core';
import { extraStamp } from '@/lib/ledger/extras';
import { recordRefund } from '@/lib/ledger/refunds-by-hand';
import { markReturned } from '@/lib/ledger/returned';
import { homeLeases } from '@/lib/ledger/store';
import { openHome } from '@/lib/listings/offered';
import { askQuestion } from '@/lib/listings/questions';
import { saveListing } from '@/lib/listings/store';
import { membersOf } from '@/lib/messages/core';
import { sendMessage, type NewFile, type Outgoing } from '@/lib/messages/store';
import { PaymentReminders } from '@/lib/notifications/reminders';
import { setNotice } from '@/lib/notifications/settings';
import type { Where } from '@/lib/rules/core';
import { sendRuleMails } from '@/lib/rules/news';
import { removeRule, saveRule, tellRule } from '@/lib/rules/store';
import { decline } from '@/lib/screening/decline';
import { recordReport } from '@/lib/screening/review';
import { createStorageAdapter } from '@/lib/storage/config';
import { smallLease } from '../lease-create/small-lease';

const DAY = 86_400_000;
const day = (date: Date) => date.toISOString().slice(0, 10);

/**
 * A landlord with something in every table. Every text holds the landlord's own word, and every amount
 * has odd cents, so that both can be found wherever they turn up. What comes back are ids and other
 * things that can be sent to the app, and nothing but strings.
 */
export async function completeLandlord(
  client: PrismaClient,
  word: string,
  now = new Date(),
  /** Of the password they all sign in with. */
  passwordHash = 'never:matches',
) {
  const odd = ([...word].reduce((sum, letter) => sum + letter.charCodeAt(0), 0) % 80) + 11;
  const amount = (whole: number) => `${whole + odd}.${odd}`;
  const first = (away: number) => new Date(`${addMonths(monthKey(now), away)}-01T00:00:00.000Z`);
  const eve = (away: number) => new Date(first(away).getTime() - DAY);
  const ago = (days: number) => new Date(now.getTime() - days * DAY);

  const { id: organizationId } = await client.organization.create({
    data: {
      name: `${word} Homes LLC`,
      address: `${word} House\n8 ${word} Road\nAustin, TX 78701`,
      phone: '(512) 555-0147',
      email: `office@${word.toLowerCase()}.example`,
      minIncomeTimes: '2.50',
      minCreditScore: 620,
      // Of two with one name, the second waits for the first, and these take some minutes.
      listingSlug: `${word.toLowerCase()}-${randomUUID().slice(0, 8)}`,
    },
  });
  const own = { organizationId };
  // An address is locked while somebody works with it, and tests stand side by side.
  const domain = `${word.toLowerCase()}-${organizationId.slice(-8)}.example`;
  const contact = (name: string) => ({
    name: `${name} ${word}`,
    email: `${name.toLowerCase()}@${domain}`,
    phone: '(512) 555-0142',
  });

  const user = async (role: 'MANAGER' | 'OWNER' | 'TENANT', name: string, emailChange?: object) =>
    client.user.create({ data: { ...own, role, ...contact(name), passwordHash, emailChange } });
  const { email: to } = contact('Mona');
  const manager = await user('MANAGER', 'Mona', {
    ...{ before: `mona-lisa@${domain}`, at: ago(2).getTime(), to },
  });
  const owner = await user('OWNER', 'Oscar');
  const otherOwner = await user('OWNER', 'Otto');
  const { id: newOwner } = await client.user.create({
    data: { ...own, role: 'OWNER', ...contact('Ophelia') },
  });
  const helper = async (name: string, area: Area) => {
    const data = { ...own, role: 'HELPER' as const, areas: [area], ...contact(name), passwordHash };
    return (await client.user.create({ data })).id;
  };
  const helpers = {
    repairs: await helper('Hank', 'REPAIRS'),
    leasing: await helper('Hope', 'LEASING'),
    books: await helper('Hugh', 'MONEY'),
  };
  const { id: newHelper } = await client.user.create({
    data: { ...own, role: 'HELPER', areas: ['REPAIRS'], ...contact('Hazel') },
  });
  const boss = { ...own, role: 'MANAGER' as const, subjectId: manager.id };
  const sender = { ...boss, name: manager.name, email: manager.email };

  const property = async (name: string, over: Partial<Prisma.PropertyUncheckedCreateInput> = {}) =>
    (
      await client.property.create({
        data: {
          ...own,
          name: `${name} ${word}`,
          type: 'MULTI_UNIT',
          street: `12 ${word} Lane`,
          city: 'Austin',
          state: 'TX',
          postalCode: '78701',
          yearBuilt: 1990,
          purchasePrice: amount(400_000),
          downPayment: amount(90_000),
          loanAmount: amount(310_000),
          ...over,
        },
      })
    ).id;
  const court = await property('Court', { ownerId: owner.id });
  const house = await property('House', { ownerId: otherOwner.id, type: 'SINGLE_UNIT' });
  const archived = await property('Barn', { archivedAt: ago(20) });

  let floor = 0;
  const unit = async (
    number: string,
    status: 'OCCUPIED' | 'VACANT' = 'OCCUPIED',
    over: Partial<Prisma.UnitUncheckedCreateInput> = {},
  ) =>
    (
      await client.unit.create({
        data: {
          ...own,
          propertyId: court,
          number: `${number} ${word}`,
          status,
          floor: ++floor,
          bedrooms: 2,
          bathrooms: '1.0',
          squareFeet: 850,
          listedRent: amount(1_900),
          marketRent: amount(1_950),
          marketRentSetById: manager.id,
          marketRentSetByName: manager.name,
          marketRentSetAt: ago(9),
          amenities: [`${word} view`],
          ...over,
        },
      })
    ).id;
  const units = {
    signed: await unit('1A'),
    neighbor: await unit('1B'),
    draft: await unit('2A', 'VACANT'),
    sent: await unit('2B'),
    elsewhere: await unit('3A'),
    ending: await unit('3B'),
    over: await unit('4A'),
    begun: await unit('4B'),
    byHand: await unit('4C', 'VACANT'),
    vacant: await unit('5A', 'VACANT'),
    empty: await unit('5B', 'VACANT'),
    settled: await unit('6A', 'VACANT'),
    house: await unit('Whole', 'VACANT', { propertyId: house, isImplicit: true }),
    archived: await unit('Loft', 'VACANT', { propertyId: archived }),
  };

  const tenant = async (name: string, login = false) => {
    const account = login ? await user('TENANT', name) : null;
    const row = await client.tenant.create({
      data: {
        ...own,
        ...contact(name),
        userId: account?.id,
        smsRemindersEnabled: true,
        emergencyContactName: `Aunt of ${word}`,
        emergencyContactPhone: '(512) 555-0143',
        emergencyContactRelationship: 'Aunt',
      },
    });
    return { ...row, account };
  };
  const tess = await tenant('Tess', true);
  const ned = await tenant('Ned', true);
  const people = {
    dana: await tenant('Dana'),
    sam: await tenant('Sam', true),
    eve: await tenant('Eve', true),
    olga: await tenant('Olga'),
    rita: await tenant('Rita'),
    gus: await tenant('Gus'),
    pete: await tenant('Pete'),
    lone: await tenant('Lone'),
    // Rented here before, and applies again.
    zoe: await tenant('Zoe'),
  };

  // Templates come first: a lease says which one it was written from.
  const { id: template } = await createTemplate(
    organizationId,
    { kind: 'content', content: { ...smallLease(), name: `Lease ${word}`, state: 'TX' } },
    manager.name,
    client,
  );
  const wording = async (id: string) => {
    const row = await client.leaseTemplate.findUniqueOrThrow({
      where: { id },
      include: { items: { orderBy: { sortOrder: 'asc' } } },
    });
    return {
      revision: row.draftRevision,
      content: {
        ...smallLease([
          { ...smallLease().items[0], id: 'quiet', title: `Quiet ${word}`, body: `Be ${word}.` },
          {
            ...{ ...smallLease().items[0], id: 'returned', title: 'Returned payment' },
            body: 'A returned payment costs {{returned_payment_fee}}.',
          },
        ]),
        name: row.name,
        state: 'TX',
      },
    };
  };
  const by = manager.name;
  await saveTemplateDraft(organizationId, template, { ...(await wording(template)), by }, client);
  const { draftRevision } = await client.leaseTemplate.findUniqueOrThrow({
    where: { id: template },
  });
  await publishTemplate(organizationId, template, { revision: draftRevision, by }, client);
  // The one with changes that nobody has published yet.
  const { id: editing } = await createTemplate(
    organizationId,
    { kind: 'copy', templateId: template },
    by,
    client,
  );
  await saveTemplateDraft(organizationId, editing, { ...(await wording(editing)), by }, client);
  const { id: putAway } = await createTemplate(
    organizationId,
    { kind: 'content', content: { ...smallLease(), name: `Old lease ${word}`, state: 'TX' } },
    by,
    client,
  );
  await archiveTemplate(organizationId, putAway, true, client);
  await client.property.update({
    where: { id: court },
    data: { defaultLeaseTemplateId: template },
  });

  const written = async (unitId: string, person: typeof tess, startDate: Date, step = 5) => {
    const draft = settle({
      ...(await newLeaseDraft(organizationId, { unitId, tenants: [person] }, client)),
      ...startingFees(smallLease(), 'TX', amount(1_500)),
      returnedPaymentFee: `19.${odd}`,
      startDate: day(startDate),
      monthlyRent: amount(1_500),
      deposit: amount(1_600),
      lessorAddress: `100 ${word} Street`,
      occupants: `Little ${word}`,
    });
    const saved = await saveLeaseDraft(organizationId, { step, draft }, client);
    if (!saved.ok) throw new Error(JSON.stringify(saved));
    return saved.leaseId;
  };
  const rented = async (
    unitId: string,
    person: typeof tess,
    [from, until]: [Date, Date],
    over: Partial<Prisma.LeaseUncheckedCreateInput> = {},
  ) => {
    const { id } = await client.lease.create({
      data: {
        ...own,
        unitId,
        startDate: from,
        endDate: until,
        monthlyRent: amount(1_400),
        deposit: amount(1_300),
        lateFee: amount(100),
        graceDays: 3,
        status: 'ACTIVE',
        eSignStatus: 'SIGNED',
        occupants: `Little ${word}`,
        ...over,
      },
    });
    await client.leaseTenant.create({
      data: { ...own, leaseId: id, tenantId: person.id, isPrimary: true },
    });
    return id;
  };

  const session = (account: { id: string; name: string; email: string }, tenantId?: string) =>
    client.user
      .findUniqueOrThrow({ where: { id: account.id } })
      .then(({ updatedAt }): AuthSession => ({
        ...own,
        subjectId: account.id,
        authVersion: updatedAt.getTime(),
        email: account.email,
        name: account.name,
        role: tenantId ? 'TENANT' : 'OWNER',
        tenantId,
        issuedAt: Math.floor(now.getTime() / 1000),
        expiresAt: Math.floor(now.getTime() / 1000) + 3600,
      }));
  // Files. What is in them has the word as well.
  const storage = createStorageAdapter();
  const logo = {
    storageKey: `org/${organizationId}/logo/${randomUUID()}.png`,
    width: 90,
    height: 30,
  };
  const green = { width: 90, height: 30, channels: 3, background: '#225544' } as const;
  await storage.put(logo.storageKey, await sharp({ create: green }).png().toBuffer(), 'image/png');
  const { id: logoId } = await client.companyLogo.create({ data: { ...own, ...logo } });
  const file = async (
    target:
      | { leaseId: string }
      | { propertyId: string }
      | { unitId: string }
      | { expenseId: string }
      | { conditionEntryId: string }
      | { depositDeductionId: string },
    kind: 'LEASE' | 'ADDENDUM' | 'ID' | 'PHOTO' | 'RECEIPT',
    over: Partial<Prisma.DocumentUncheckedCreateInput> = {},
    picture?: Buffer,
  ) => {
    const [[key, id]] = Object.entries(target);
    const photo = kind === 'PHOTO';
    const name = `${kind.toLowerCase()} ${word}.${photo ? 'jpg' : 'pdf'}`;
    const storageKey = `org/${organizationId}/${key.slice(0, -2)}/${id}/${randomUUID()}-${name}`;
    const body =
      picture ??
      (photo
        ? Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xfe]), Buffer.from(`Photo of ${word}`)])
        : Buffer.from(`%PDF-1.4\n% ${kind} of ${word}\n%%EOF\n`));
    const mimeType = photo ? 'image/jpeg' : 'application/pdf';
    await storage.put(storageKey, body, mimeType);
    return client.document.create({
      data: {
        ...own,
        ...target,
        kind,
        name,
        storageKey,
        sizeBytes: body.length,
        mimeType,
        caption: photo ? `View of ${word}` : null,
        ...over,
      },
    });
  };

  const start = async (leaseId: string) => {
    await activateLease(organizationId, leaseId, client);
    return sendLeaseForSignature(organizationId, leaseId, client, {
      sentById: manager.id,
      invites: true,
    });
  };

  const signed = await written(units.signed, tess, first(-9));
  const copy = await start(signed);
  for (const who of [await session(tess.account!, tess.id), await session(owner)])
    await submitLeaseSignature(
      who,
      signed,
      {
        agreementId: copy.id,
        snapshotHash: copy.snapshotHash,
        fullName: who.name,
        email: who.email,
        phone: '(512) 555-0142',
        consent: true,
        consentVersion: SIGNATURE_CONSENT_VERSION,
      },
      client,
    );
  const neighbor = await rented(units.neighbor, ned, [first(-6), eve(6)], {
    noticeGivenAt: first(-1),
  });
  const draft = await written(units.draft, people.dana, first(1));
  const sent = await written(units.sent, people.sam, first(1));
  const pool = await file({ leaseId: sent }, 'ADDENDUM');
  const waiting = await start(sent);
  const ending = await rented(units.ending, people.eve, [first(-10), eve(2)]);
  const over = await rented(units.over, people.olga, [first(-14), eve(-2)], { term: 'FIXED' });
  const begun = await written(units.begun, people.rita, first(1));
  await activateLease(organizationId, begun, client);
  const byHand = await written(units.byHand, people.pete, first(1));
  await signedOnPaper(organizationId, byHand, first(0), by, { client, now });
  const gone = await rented(units.vacant, people.gus, [first(-15), eve(-3)], {
    status: 'ENDED',
    moveOutDate: eve(-3),
  });
  // Where Ned lived before.
  const settled = await rented(units.settled, ned, [first(-20), eve(-7)], {
    status: 'ENDED',
    moveOutDate: eve(-7),
  });
  const { leaseId: elsewhere } = await bringInLease(
    organizationId,
    units.elsewhere,
    {
      known: [],
      tenants: [contact('Paula'), contact('Quinn'), contact('Ruth')],
      startDate: first(-5),
      endDate: eve(7),
      term: 'FIXED',
      monthlyRent: amount(1_700),
      rentDueDay: 1,
      chargedFrom: first(0),
      deposit: amount(1_800),
      depositPaid: true,
      lateFee: amount(100),
      graceDays: 2,
    },
    by,
    { client, now },
  );
  const [paula, quinn, ruth] = await client.tenant.findMany({
    where: { leases: { some: { leaseId: elsewhere } } },
    orderBy: { name: 'asc' },
  });
  // One of them has left by now.
  await moveOut(organizationId, elsewhere, ruth.id, eve(-1), { client, now, actorName: by });
  // Soon, it is more.
  await updateLeaseTerms(organizationId, elsewhere, { monthlyRent: amount(1_750) }, client, now, {
    from: first(2),
    actorName: by,
  });
  await client.leaseEvent.create({
    data: {
      ...own,
      leaseId: signed,
      kind: 'NOTE',
      tenantId: tess.id,
      actorName: by,
      message: `Called ${word}`,
    },
  });

  // Money: rent of each month, some of it paid.
  const pay = async (
    leaseId: string,
    over: Omit<Prisma.PaymentUncheckedCreateInput, 'leaseId' | 'organizationId'>,
  ) =>
    (await client.payment.create({ data: { ...own, leaseId, status: 'SUCCEEDED', ...over } })).id;
  const card = await pay(signed, {
    amount: amount(1_500),
    paidAt: first(-3),
    createdAt: first(-3),
    providerReference: `charge_${randomUUID()}`,
  });
  const checkFor = (paid: string, month: number) =>
    pay(signed, {
      amount: paid,
      paidAt: first(month),
      createdAt: first(month),
      providerReference: `manual:${signed}:${randomUUID()}`,
      paidWith: 'CHECK',
      checkNumber: `No ${word}`,
      note: `Late again, ${word}`,
    });
  // One was for more than the rent, and one never cleared.
  const tooMuch = toCents(amount(10));
  const check = await checkFor(((toCents(amount(1_500)) + tooMuch) / 100).toFixed(2), -2);
  const bounced = await checkFor(amount(1_500), -1);
  await recordRefund(
    organizationId,
    { paymentId: check, key: randomUUID() },
    {
      ...{ amountCents: tooMuch, refundedOn: first(-2), paidWith: 'CHECK' },
      ...{ checkNumber: `Back ${word}`, note: `Too much, ${word}` },
    },
    { client, now },
  );
  const { id: refund } = await client.payment.findFirstOrThrow({
    where: { ...own, refundedWith: 'CHECK' },
  });
  await markReturned(
    { organizationId, name: by },
    bounced,
    { returnedOn: new Date(day(ago(2))), feeCents: toCents(amount(35)) },
    { client, now },
  );
  const bank = await pay(neighbor, {
    amount: amount(300),
    status: 'PENDING',
    createdAt: ago(20),
    providerReference: `charge_${randomUUID()}`,
  });
  await pay(over, {
    amount: amount(1_400),
    paidAt: first(-4),
    createdAt: first(-4),
    providerReference: `manual:${over}:${randomUUID()}`,
    paidWith: 'CASH',
  });
  const charge = async (leaseId: string, whole: number, description: string) =>
    (
      await client.charge.create({
        data: {
          ...own,
          leaseId,
          kind: 'OTHER',
          amount: amount(whole),
          dueDate: ago(30),
          description,
        },
      })
    ).id;
  await client.charge.create({
    data: {
      ...{ ...own, leaseId: settled, kind: 'DEPOSIT', amount: amount(1_300) },
      ...{ dueDate: first(-20), description: `setup:deposit:${settled}` },
    },
  });
  await pay(settled, {
    amount: amount(1_300),
    paidAt: first(-20),
    createdAt: first(-20),
    providerReference: `manual:${settled}:${randomUUID()}`,
    paidWith: 'CASH',
  });
  const extra = await charge(signed, 130, `Lost key ${word}`);
  await charge(gone, 230, `Broken door ${word}`);
  await ensureRentCharges(organizationId, now, client);
  await client.payout.create({
    data: {
      ...own,
      propertyId: court,
      month: monthKey(first(-3)),
      provider: 'mock',
      providerReference: `payout_${randomUUID()}`,
      amount: amount(1_500),
      status: 'paid',
      arrivalDate: first(-2),
    },
  });
  const { id: payout } = await client.payout.create({
    data: {
      ...own,
      propertyId: court,
      month: monthKey(first(-2)),
      provider: 'manual',
      providerReference: `manual:payout:${organizationId}:${randomUUID()}`,
      amount: amount(1_100),
      keptAmount: amount(160),
      status: 'paid',
      sentOn: first(-1),
      paidWith: 'CHECK',
      checkNumber: `Payout ${word}`,
      note: `Less my fee, ${word}`,
    },
  });
  const { id: savedCard } = await client.paymentMethod.create({
    data: {
      ...own,
      tenantId: tess.id,
      provider: 'mock',
      providerToken: `pm_${randomUUID()}`,
      customer: `cus_${randomUUID()}`,
      type: 'card',
      last4: '4242',
      brand: `Card of ${word}`,
      funding: 'credit',
    },
  });
  const { id: savedBank } = await client.paymentMethod.create({
    data: {
      ...own,
      tenantId: tess.id,
      provider: 'mock',
      providerToken: `pm_${randomUUID()}`,
      type: 'ach',
      last4: '6789',
      brand: `Bank near ${word}`,
    },
  });
  // Stripe waits for the landlord's details. Until it has them, tenants make test payments.
  await client.paymentAccount.create({
    data: {
      ...{ ...own, provider: 'stripe', live: false, checkedAt: now },
      // No two of them may be the same, also not in tests that run at the same time.
      accountId: `acct_of_${word}_${randomUUID()}`,
    },
  });
  // Her autopay. It has paid the rent of three months ago.
  const { id: autopayId } = await client.autopay.create({
    data: {
      ...own,
      tenantId: tess.id,
      unitId: units.signed,
      paymentMethodId: savedCard,
      upTo: amount(1_500),
      since: first(-4),
      agreedAt: first(-4),
    },
  });
  const { id: autopayRunId } = await client.autopayRun.create({
    data: {
      ...own,
      autopayId,
      leaseId: signed,
      dueDate: first(-3),
      paymentMethodId: savedCard,
      amount: amount(1_500),
      status: 'DONE',
      createdAt: first(-3),
    },
  });
  await client.payment.update({
    where: { id: card },
    data: { autopayRunId, paymentMethodId: savedCard, cardFee: amount(40) },
  });
  const { id: expense } = await client.expense.create({
    data: {
      ...own,
      propertyId: court,
      unitId: units.signed,
      category: 'REPAIRS',
      amount: amount(240),
      occurredOn: first(-1),
      description: `Gutter ${word}`,
      vendor: `Roofs by ${word}`,
    },
  });
  const { id: mortgage } = await client.mortgage.create({
    data: {
      ...own,
      propertyId: court,
      lender: `Bank of ${word}`,
      monthlyPayment: amount(1_200),
      firstPaymentOn: first(-20),
    },
  });
  const { id: value } = await client.propertyValue.create({
    data: {
      ...own,
      propertyId: court,
      amount: amount(610_000),
      valuedOn: first(-3),
      source: `Appraisal by ${word}`,
    },
  });
  const { id: repeating } = await client.repeatingCost.create({
    data: {
      ...own,
      propertyId: court,
      category: 'HOA',
      amount: amount(95),
      vendor: `Dues of ${word}`,
      description: `Garden of ${word}`,
      everyMonths: 3,
      startsOn: first(-2),
      nextOn: first(1),
    },
  });
  const { id: income } = await client.otherIncome.create({
    data: {
      ...own,
      propertyId: court,
      unitId: units.signed,
      category: 'STORAGE',
      amount: amount(55),
      receivedOn: first(-1),
      payer: `Neighbor of ${word}`,
      description: `Attic of ${word}`,
    },
  });
  const { id: incomeBack } = await client.repeatingIncome.create({
    data: {
      ...own,
      propertyId: court,
      category: 'PARKING',
      amount: amount(85),
      payer: `Bakery of ${word}`,
      description: `Space of ${word}`,
      everyMonths: 3,
      startsOn: first(-2),
      nextOn: first(1),
    },
  });
  await client.loanInterest.create({
    data: {
      ...own,
      mortgageId: mortgage,
      year: first(-12).getUTCFullYear(),
      amount: amount(8_000),
    },
  });

  // Returns: what was worked out about a property.
  const analysis = analysisService(boss, client);
  const loaded = await analysis.loadDraft(court, now);
  if (!loaded.ok) throw new Error(JSON.stringify(loaded));
  const roi = await analysis.save({
    propertyId: court,
    expectedRevision: 0,
    status: 'DRAFT',
    payload: loaded.data.payload,
  });
  if (!roi.ok) throw new Error(JSON.stringify(roi));
  await client.propertyRoiProvenance.create({
    data: { ...own, propertyId: court, label: `Guess of ${word}`, values: {} },
  });

  // What a home was like as they moved in, and as somebody else moved out.
  const conditionAt = async (
    leaseId: string,
    at: 'MOVE_IN' | 'MOVE_OUT',
    data: Partial<Prisma.ConditionReportUncheckedCreateInput> = {},
  ) => (await client.conditionReport.create({ data: { ...own, leaseId, at, ...data } })).id;
  const roomIn = async (reportId: string, name: string, position = 0) =>
    (
      await client.conditionRoom.create({
        data: { ...own, reportId, name: `${name} ${word}`, position },
      })
    ).id;
  const seenIn = async (roomId: string, who: typeof tess | null, text: string | null) =>
    (
      await client.conditionEntry.create({
        data: {
          ...{ ...own, roomId, text },
          ...(who
            ? { side: 'TENANT', by: who.name, byId: who.id }
            : { side: 'LANDLORD', by: manager.name, byId: manager.id }),
        },
      })
    ).id;
  const movedIn = await conditionAt(signed, 'MOVE_IN');
  const kitchen = await roomIn(movedIn, 'Kitchen');
  const balcony = await roomIn(movedIn, 'Balcony', 1);
  const seen = {
    note: await seenIn(kitchen, null, `Scratch of ${word}`),
    photo: await seenIn(kitchen, null, null),
    hers: await seenIn(kitchen, tess, `Stain of ${word}`),
    herPhoto: await seenIn(kitchen, tess, null),
  };
  await client.conditionEntry.update({ where: { id: seen.note }, data: { editedAt: ago(2) } });
  // He signed it on paper, a day later than the lease has it.
  const movedOut = await conditionAt(gone, 'MOVE_OUT', {
    ...{ day: first(-3), tenantOn: first(-3), tenantBy: people.gus.name },
    ...{ paperBy: manager.name, paperOn: ago(30) },
  });
  const hall = await roomIn(movedOut, 'Hall');
  await seenIn(hall, null, `Door of ${word} is broken`);
  // His deposit, which nobody has given back yet.
  const { id: depositReturn } = await client.depositReturn.create({
    data: {
      ...own,
      leaseId: gone,
      within: '30 days',
      held: amount(1_300),
      interest: amount(110),
      sendTo: `9 ${word} Road, Austin, TX 78702`,
      sendToBy: `Gus ${word}`,
      sendToOn: ago(9),
      replyTo: `100 ${word} Street`,
      note: `Thank you from ${word}.`,
      dueOn: ago(-9),
    },
  });
  const { id: deduction } = await client.depositDeduction.create({
    data: {
      ...own,
      returnId: depositReturn,
      what: `Door for ${word}`,
      amount: amount(260),
      roomId: hall,
    },
  });

  // Files.
  const paper = await file({ leaseId: signed }, 'LEASE');
  const idCard = await file({ leaseId: signed }, 'ID');
  const cover = await file({ propertyId: court }, 'PHOTO', { isCover: true, sortOrder: 0 });
  const photo = await file({ propertyId: court }, 'PHOTO', { sortOrder: 1 });
  const room = await file({ unitId: units.vacant }, 'PHOTO', { sortOrder: 0 });
  const leak = await file({ unitId: units.signed }, 'PHOTO', { sortOrder: 0 });
  const receipt = await file({ expenseId: expense }, 'RECEIPT');
  const bill = await file({ depositDeductionId: deduction }, 'RECEIPT');
  // What became of Ned's deposit is on its statement, and on the ledger.
  const lately = { client, now: ago(3), storage };
  const mona: Person = { ...own, side: 'LANDLORD', id: manager.id, name: manager.name };
  const cleaned = { what: `Cleaning for ${word}`, cents: toCents(amount(150)), roomId: null };
  const cleaning = await saveDeduction(mona, settled, null, cleaned, lately);
  const cleaner = await file({ depositDeductionId: cleaning }, 'RECEIPT');
  const { seen: inHand } = (await readStatement(client, organizationId, settled, lately.now))!;
  const { returnId } = await sendStatement(
    mona,
    settled,
    {
      seen: inHand,
      paid: { with: 'CHECK', checkNumber: `No ${word}`, on: day(lately.now) },
    },
    lately,
  );
  const { letterId } = await client.depositReturn.findUniqueOrThrow({ where: { id: returnId } });
  // Some that can be looked at. Where they were taken is nobody's business.
  const picture = await sharp({
    create: { width: 60, height: 40, channels: 3, background: '#7799aa' },
  })
    .withExif({ IFD0: { ImageDescription: `Window of ${word}` } })
    .jpeg()
    .toBuffer();
  const view = await file({ unitId: units.vacant }, 'PHOTO', { sortOrder: 1 }, picture);
  const sink = await file({ conditionEntryId: seen.photo }, 'PHOTO', {}, picture);
  await file({ conditionEntryId: seen.herPhoto }, 'PHOTO', {}, picture);
  // One that has just been uploaded, and that the app doesn't know of yet.
  const uploaded = `org/${organizationId}/lease/${signed}/${randomUUID()}-new.pdf`;
  await storage.put(uploaded, Buffer.from('%PDF-1.4\n%%EOF\n'), 'application/pdf');

  // What everybody may see of the home that is free, and what somebody wants to know about it.
  const asks = { rent: amount(1_900), deposit: amount(2_050), fee: amount(230) };
  const offeredAt = await saveListing(
    boss,
    units.vacant,
    {
      rentCents: toCents(asks.rent),
      depositCents: toCents(asks.deposit),
      moveInFeeCents: toCents(asks.fee),
      freeOn: null,
      pets: 'CATS',
      text: `Two rooms with a view of ${word}.`,
      phone: '(512) 555-0145',
      showsAddress: true,
      photos: [view.id],
    },
    { client, now: ago(6), storage },
  );
  const [, , landlordSlug, homeSlug] = offeredAt.href.split('/');
  const toLet = await openHome(landlordSlug, homeSlug, client);
  if (!toLet?.home) throw new Error('The listing is not open.');
  const question = await askQuestion(
    toLet.listing,
    { ...contact('Quinn'), text: `Is there parking at ${word}?` },
    { client, now: ago(2) },
  );

  // What they write to each other. The last of it went to everybody in the building.
  const writes = (
    who: Person,
    to: Outgoing['to'],
    text: string,
    days: number,
    files: NewFile[] = [],
    key = randomUUID(),
  ) => sendMessage(who, { to, text, files, key }, { client, now: ago(days), storage });
  const oneOf = ({ id, name }: typeof tess): Person => ({ ...own, side: 'TENANT', id, name });
  const attached = (name: string, body: Uint8Array | null): NewFile =>
    body
      ? { name: `${name} of ${word}.jpg`, type: 'image/jpeg', body }
      : {
          name: `${name} of ${word}.pdf`,
          type: 'application/pdf',
          body: Buffer.from(`%PDF-1.4\n% ${name} of ${word}\n%%EOF\n`),
        };
  const herKey = randomUUID();
  const parking = `Is there parking behind ${word}?`;
  const herQuestion = await writes(oneOf(tess), { members: tess.id }, parking, 4, [], herKey);
  const answer = await writes(mona, { members: tess.id }, `At the gate of ${word}`, 3, [
    attached('Map', null),
    attached('Gate', picture),
  ]);
  const his = await writes(oneOf(ned), { members: ned.id }, `The hall of ${word} is dark`, 2, [
    attached('Hall', picture),
  ]);
  const roommates = await client.leaseTenant.findMany({ where: { leaseId: elsewhere } });
  const both = membersOf(roommates.map(({ tenantId }) => tenantId));
  await writes(mona, { members: both }, `Welcome to ${word}`, 2);
  const everyone = await writes(mona, { building: court }, `No water at ${word} on Monday`, 1);
  const sentWith = async (messageId: string, kind: 'PHOTO' | 'OTHER') =>
    (await client.document.findFirstOrThrow({ where: { ...own, messageId, kind } })).id;

  // What is asked of them besides the lease: everywhere, in one building, and of one lease. The last
  // was taken back.
  const rule = async (title: string, where: Partial<Where>, days: number) => {
    const key = randomUUID();
    const { id } = await saveRule(
      mona,
      null,
      {
        ...{ title: `${title} at ${word}`, text: `${title} of ${word} is for everybody.` },
        ...{ where: { propertyId: null, leaseId: null, ...where }, startsOn: first(1) },
        ...{ keep: [], tell: false },
      },
      { files: [attached(title, null)], key },
      { client, now: ago(days), storage },
    );
    const { id: file } = await client.document.findFirstOrThrow({ where: { houseRuleId: id } });
    return { id, key, file };
  };
  const rules = {
    everywhere: await rule('Quiet', {}, 6),
    court: await rule('Trash', { propertyId: court }, 5),
    hers: await rule('Dog', { leaseId: signed }, 4),
    his: await rule('Bike', { leaseId: neighbor }, 4),
    gone: await rule('Pool', {}, 8),
  };
  await removeRule(mona, rules.gone.id, { tell: false }, { client, now: ago(3) });

  // Repairs.
  const { id: vendor } = await client.vendor.create({
    data: { ...own, name: `Pipes by ${word}`, trade: 'Plumbing', email: `pipes@${domain}` },
  });
  const { id: otherVendor } = await client.vendor.create({
    data: { ...own, name: `Wires by ${word}`, trade: 'Electric' },
  });
  const repair = await client.maintenanceRequest.create({
    data: {
      ...own,
      propertyId: court,
      unitId: units.signed,
      title: `Tap of ${word} drips`,
      description: `In the kitchen of ${word}`,
      status: 'ASSIGNED',
      priority: 'HIGH',
      vendorId: vendor,
      vendorName: `Pipes by ${word}`,
      tenantId: tess.id,
      createdAt: ago(5),
    },
  });
  const event = {
    ...own,
    maintenanceRequestId: repair.id,
    actorId: manager.id,
    createdAt: ago(1),
  };
  const said = async (data: Pick<typeof event, 'maintenanceRequestId' | 'actorId'>, body: string) =>
    (await client.maintenanceEvent.create({ data: { ...event, ...data, kind: 'COMMENT', body } }))
      .id;
  const herComment = await said(event, `Coming on Monday, ${word}`);
  await client.maintenanceEvent.create({
    data: { ...event, kind: 'STATUS_CHANGED', fromStatus: 'NEW', toStatus: 'ASSIGNED' },
  });
  // The office itself found something that is about all of a building.
  const shared = await client.maintenanceRequest.create({
    data: { ...own, propertyId: court, title: `Hall of ${word} is dark`, createdAt: ago(4) },
  });
  const inHall = { maintenanceRequestId: shared.id, actorId: manager.id };
  await client.maintenanceEvent.create({
    data: { ...event, ...inHall, kind: 'CREATED', createdAt: ago(4) },
  });
  const hisComment = await said(
    { ...inHall, actorId: helpers.repairs },
    `New bulbs are in, ${word}`,
  );
  await client.maintenancePhoto.create({
    data: {
      ...own,
      maintenanceRequestId: repair.id,
      storageKey: leak.storageKey,
      sizeBytes: leak.sizeBytes,
      mimeType: leak.mimeType,
      documentId: leak.id,
    },
  });

  // People who want to live there.
  const applied = async (
    name: string,
    over: Partial<Prisma.ApplicationUncheckedCreateInput> = {},
  ) =>
    (
      await client.application.create({
        data: {
          ...own,
          unitId: units.vacant,
          applicantName: `${name} ${word}`,
          applicantEmail: `${name.toLowerCase()}@${domain}`,
          phone: '(512) 555-0144',
          monthlyIncome: amount(5_200),
          moveInDate: first(1),
          appliedAt: ago(4),
          note: `Asked about ${word}`,
          ...over,
        },
      })
    ).id;
  await client.providerConnection.createMany({
    data: [
      { kind: 'SCREENING' as const, provider: 'transunion' },
      { kind: 'COMPS' as const, provider: 'rentrange' },
    ].map((connection) => ({
      ...own,
      ...connection,
      status: 'CONNECTED' as const,
      settings: { mode: 'mock', accountId: `account of ${word}` },
    })),
  });
  await client.providerConnection.create({
    data: {
      ...own,
      kind: 'PAYMENTS',
      provider: 'settings',
      settings: { takesCards: true, passProcessingFees: true },
    },
  });
  const { id: applicationGroupId } = await client.applicationGroup.create({
    data: { ...own, unitId: units.vacant },
  });
  const applications = {
    toScreen: await applied('Xena'),
    inReview: await applied('Yara', { applicationGroupId }),
    chosen: await applied('Zoe', { applicationGroupId }),
    declined: await applied('Uma'),
    withdrawn: await applied('Vera'),
  };
  await withdrawApplication(boss, applications.withdrawn, { client, now });
  await client.screeningConsent.create({
    data: {
      ...own,
      applicationId: applications.toScreen,
      provider: 'transunion',
      consentedAt: ago(1),
      consentVersion: 'v1',
    },
  });
  const report = {
    income: amount(5_300),
    credit: 700,
    background: 'clear' as const,
    evictions: 'clear' as const,
    agreed: true,
  };
  for (const id of [applications.inReview, applications.chosen, applications.declined])
    await recordReport(boss, id, report, { client, now });
  await chooseApplicant(boss, applications.chosen, true, { client, now });
  // Nobody has emailed her the letter about it yet.
  const letter = new FormData();
  for (const [name, value] of Object.entries({
    ...{ reason: 'other', other: `Not for ${word}` },
    ...{ company: 'on', name: `Reports of ${word}`, address: `7 ${word} Way`, phone: '5125550145' },
  }))
    letter.set(name, value);
  await decline(
    sender,
    [applications.declined],
    letter,
    { mode: 'off', reason: '' },
    { client, now },
  );
  const invite = (name: string) =>
    createInvitation(
      boss,
      {
        fullName: `${name} ${word}`,
        email: `${name.toLowerCase()}@${domain}`,
        propertyId: house,
        unitId: units.house,
        requestKey: randomUUID(),
      },
      client,
    );
  const invited = await invite('Wanda');
  const expired = await invite('Walt');
  await client.applicationInvitation.update({
    where: { id: expired.id },
    data: { expiresAt: ago(1) },
  });

  // What was sent to them.
  const channel = {
    mode: 'sandbox' as const,
    origin: 'https://rentals.example',
    transport: { name: 'mock', send: async () => ({ status: 'MOCK_RECORDED' as const }) },
  };
  await manageInvitation(
    boss,
    invited.id,
    { intent: 'send', generation: 1, requestKey: randomUUID() },
    client,
    process.env,
    async () => channel.transport,
  );
  await client.applicationInvitationAttempt.updateMany({
    where: { invitationId: invited.id },
    data: { createdAt: ago(1) },
  });
  for (const kind of ['RENT_LATE', 'REPAIR_UPDATE'] as const)
    await setNotice(boss, kind, true, { client, now: first(-1) });
  await setLateFees(organizationId, true, { client, now: first(-1) });
  const offer = async (leaseId: string) => {
    const terms = { rent: amount(1_550), until: day(eve(15)), email: true };
    await sendOffer(sender, leaseId, terms, channel, { client, now });
    return (await client.renewalOffer.findFirstOrThrow({ where: { leaseId } })).id;
  };
  const offered = await offer(signed);
  await tellRule(mona, rules.everywhere.id, { client, now: ago(1) });
  await sendRuleMails(organizationId, channel, { client, now });
  const noted = async (about: object, text: string) => {
    const data = { ...own, authorName: by, body: `${text} ${word}`, editedAt: ago(2), ...about };
    return (await client.note.create({ data })).id;
  };
  const note = {
    tenant: await noted({ tenantId: tess.id }, 'Has a dog called'),
    lease: await noted({ leaseId: signed }, 'Would stay two more years, says'),
    home: await noted({ propertyId: court, unitId: units.signed }, 'The shut-off is behind'),
    building: await noted({ propertyId: court }, 'The boiler key is with'),
  };
  await client.webhookEvent.create({
    data: {
      ...own,
      provider: 'mock',
      externalEventId: `evt_${randomUUID()}`,
      eventType: 'payment.succeeded',
      payloadHash: word,
    },
  });
  // Not yet, so that nobody owes anything else for it.
  const garage = { id: randomUUID(), name: `Garage ${word}`, cents: toCents(amount(40)) };
  const monthly = { ...garage, from: monthKey(first(2)), until: null };
  await addExtra(organizationId, signed, monthly, { client, now, actorName: by });

  // The last thing: what they say has to be true still when they are looked at.
  const reminders = new PaymentReminders(
    client,
    async () => channel.transport,
    () => now,
  );
  const remind = (leaseId: string) => reminders.preview(boss, leaseId, 'EMAIL');
  const reminded = await reminders.dispatch(boss, (await remind(neighbor)).id, randomUUID());
  const { id: preview } = await remind(signed);
  const mail = await client.emailDelivery.findFirstOrThrow({ where: own, orderBy: { id: 'asc' } });
  const { rows } = leaseLedger(
    await client.lease.findUniqueOrThrow({
      where: { id: signed },
      include: { charges: true, payments: true, unit: { select: { leases: homeLeases } } },
    }),
    now,
  );
  const ahead = rows.findLast(({ derived }) => derived)!;

  return {
    organizationId,
    word,
    user: {
      manager: manager.id,
      ...helpers,
      owner: owner.id,
      otherOwner: otherOwner.id,
      newOwner,
      newHelper,
      tenant: tess.account!.id,
      neighbor: ned.account!.id,
    },
    email: { tess: tess.email!, owner: owner.email },
    agreement: { id: waiting.id, hash: waiting.snapshotHash },
    property: { court, house, archived },
    unit: units,
    tenant: {
      ...{ tess: tess.id, ned: ned.id, paula: paula.id, quinn: quinn.id, ruth: ruth.id },
      ...(Object.fromEntries(Object.entries(people).map(([name, { id }]) => [name, id])) as Record<
        keyof typeof people,
        string
      >),
    },
    lease: {
      ...{ signed, neighbor, draft, sent, elsewhere, ending, over, begun, byHand, gone, settled },
    },
    template: { published: template, editing, archived: putAway },
    payment: { card, check, bank, bounced },
    refund,
    payout,
    charge: {
      ...{ extra, was: rows.find(({ chargeId }) => chargeId === extra)!.stamp },
      ...{ ahead: ahead.chargeId!, aheadWas: ahead.stamp },
    },
    /** Charged with the rent of `lease.signed`. */
    monthly: { id: monthly.id, was: extraStamp(monthly) },
    method: { card: savedCard, bank: savedBank },
    expense,
    repeating,
    income,
    incomeBack,
    mortgage,
    value,
    file: {
      lease: paper.id,
      pool: pool.id,
      id: idCard.id,
      cover: cover.id,
      photo: photo.id,
      room: room.id,
      view: view.id,
      leak: leak.id,
      receipt: receipt.id,
      bill: bill.id,
      cleaner: cleaner.id,
      letter: letterId!,
      sink: sink.id,
      map: await sentWith(answer.id, 'OTHER'),
      gate: await sentWith(answer.id, 'PHOTO'),
      dark: await sentWith(his.id, 'PHOTO'),
      key: paper.storageKey,
      uploaded,
    },
    condition: {
      ...{ report: movedIn, room: kitchen, empty: balcony, ...seen },
      ...{ onPaper: movedOut, hall },
    },
    deduction,
    listing: {
      ...{ ...asks, landlord: landlordSlug, home: homeSlug },
      ...{ photo: toLet.home.photos[0].id, logo: logoId },
    },
    question: question!,
    roommates: both,
    message: { hers: herQuestion.id, key: herKey, everyone: everyone.id },
    rule: rules,
    vendor: { pipes: vendor, wires: otherVendor },
    repair: repair.id,
    repaired: repair.updatedAt.toISOString(),
    /** One that the office wrote down, about all of the building. */
    shared: { id: shared.id, updated: shared.updatedAt.toISOString() },
    comment: { hers: herComment, his: hisComment },
    note,
    application: applications,
    invitation: {
      id: invited.id,
      expired: expired.id,
      token: invitationLink(invited.tokenCipher).split('/').at(-1)!,
    },
    offer: offered,
    preview,
    attempt: reminded.attempts[0].id,
    mail: mail.id,
    month: {
      paid: monthKey(first(-2)),
      late: monthKey(first(-1)),
      now: monthKey(now),
    },
    day: { today: day(now), next: day(first(1)), last: day(eve(1)), far: day(eve(14)) },
  };
}
export type Office = Awaited<ReturnType<typeof completeLandlord>>;
