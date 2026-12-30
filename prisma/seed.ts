import type { ExpenseCategory, Prisma } from '@prisma/client';
import { fillCompany } from '../scripts/demo-seed/company';
import { fillCondition } from '../scripts/demo-seed/condition';
import { picturePng, type SceneName } from '../scripts/demo-seed/image';
import type { Hue } from '../scripts/demo-seed/looks';
import { fillMessages, type SampleMessage } from '../scripts/demo-seed/messages';
import { company } from '../scripts/demo-seed/plan';
import { fillRules, planRules } from '../scripts/demo-seed/rules';
import { receiptPdf } from '../scripts/demo-seed/receipt';
import { hashPassword } from '../src/lib/auth/password';
import { connect } from '../src/lib/db/connect';
import { buildLeasePdf } from '../src/lib/esign/pdf';
import { daysDue, nextDue } from '../src/lib/expenses/repeating';
import { monthKey, rentKey } from '../src/lib/ledger/core';
import { PHOTO_WIDTHS, slugOf, type PhotoSize } from '../src/lib/listings/core';
import { photoKey } from '../src/lib/listings/photos';
import { createStorageAdapter } from '../src/lib/storage/config';
import type { StorageAdapter } from '../src/lib/storage/types';
import { webPictures } from '../src/lib/storage/pictures';
import { sandboxReport } from '../src/lib/providers/mock';
import { ensureStandardTemplate } from '../src/lib/lease-create/template-service';
import { sampleDays, type SampleDays } from './sample-days';

const prisma = connect();
const organizationId = 'seed-rocket-rental';
const seedDemoPasswords =
  process.env.NODE_ENV !== 'production' || process.env.SEED_DEMO_PASSWORDS === '1';
const demoPasswords = {
  'seed-jordan-mills': 'JordanDemo#2026',
  'seed-robin-hale': 'RobinDemo#2026',
  'seed-alex-rivera': 'AlexDemo#2026',
};

const amenitiesByProperty: Record<string, string[]> = {
  maple: ['In-unit laundry', 'Central A/C', 'Dishwasher', 'Assigned parking'],
  harbor: ['Harbor views', 'Elevator', 'Rooftop deck', 'Gym access'],
  cedar: ['Private garage', 'Fenced patio', 'Washer/dryer hookup'],
  elm: ['Fenced yard', 'Garage', 'Central A/C'],
};

/** Floor from the unit number ("4B" -> 4); loft numbers are spread over six floors. */
function floorFor(slug: string, number: string, index: number): number | null {
  if (slug === 'elm') return 1;
  if (slug === 'cedar') return 1;
  const leading = /^(\d)[A-Z]/.exec(number);
  if (slug === 'maple' && leading) return Number(leading[1]);
  if (slug === 'harbor') return Math.floor(index / 4) + 1;
  return null;
}

/** Realistic example residents for units without a named tenant; contact data uses example.com and 555-01xx. */
const residentNames = [
  'Noah Bennett', 'Emma Carter', 'Liam Foster', 'Olivia Brooks', 'Mason Reyes', 'Ava Sullivan',
  'Ethan Hughes', 'Sophia Ramirez', 'Lucas Perry', 'Isabella Cole', 'Logan Ward', 'Mia Torres',
  'Elijah Price', 'Amelia Barnes', 'James Ortiz', 'Harper Simmons', 'Benjamin Gray', 'Evelyn Ross',
  'Henry Coleman', 'Abigail Hayes', 'Jack Russell', 'Ella Griffin', 'Owen Jenkins', 'Grace Powell',
  'Daniel Webb', 'Chloe Fisher', 'Samuel Hunt', 'Lily Dixon', 'Gabriel Stone', 'Zoe Palmer',
  'Wyatt Lane', 'Nora Fields', 'Leo Marsh', 'Hazel Burke', 'Julian Wells', 'Violet Shaw',
  'Isaac Doyle', 'Aurora Quinn', 'Caleb Moss', 'Stella Rhodes', 'Nathan Pierce', 'Maya Holt',
  'Adrian Boyd', 'Ruby Chandler', 'Miles Vaughn', 'Ivy Sutton',
];
let residentCursor = 0;
const slugify = (value: string) => value.toLowerCase().replace(/[^a-z]+/g, '.').replace(/^\.|\.$/g, '');
const contactFor = (name: string, index: number) => ({
  email: `${slugify(name)}@example.com`,
  phone: `(512) 555-01${String(10 + (index % 90)).padStart(2, '0')}`,
});

const emergencyContacts: Record<string, [string, string, string]> = {
  'Alex Rivera': ['Maria Rivera', '(512) 555-0142', 'Mother'],
  'Priya Shah': ['Dev Shah', '(512) 555-0177', 'Spouse'],
  'Sam Patel': ['Anita Patel', '(512) 555-0119', 'Sister'],
  'Tara Wu': ['Kevin Wu', '(512) 555-0163', 'Brother'],
  'Dana Kim': ['Joon Kim', '(512) 555-0108', 'Father'],
  'Marcus Okafor': ['Ngozi Okafor', '(512) 555-0134', 'Mother'],
};

type UnitSeed = {
  number: string;
  occupied: boolean;
  rent: number;
  rooms?: { bedrooms: number; bathrooms: number; squareFeet: number };
  tenant?: string;
  email?: string;
};

const maple: UnitSeed[] = [
  { number: '1A', occupied: true, rent: 1550, tenant: 'Dana Kim' },
  { number: '1B', occupied: true, rent: 1750 },
  { number: '1C', occupied: true, rent: 1650 },
  { number: '2A', occupied: true, rent: 1800, tenant: 'Priya Shah', email: 'priya.shah@example.com' },
  { number: '2B', occupied: true, rent: 1850 },
  { number: '2C', occupied: true, rent: 1800, tenant: 'Sam Patel' },
  { number: '3A', occupied: false, rent: 1600, rooms: { bedrooms: 2, bathrooms: 1, squareFeet: 860 } },
  { number: '3B', occupied: true, rent: 2050 },
  { number: '3C', occupied: true, rent: 2050 },
  { number: '4A', occupied: true, rent: 2100 },
  { number: '4B', occupied: true, rent: 1850, tenant: 'Alex Rivera', email: 'alex.rivera@email.com' },
  { number: '5D', occupied: true, rent: 2950, tenant: 'Tara Wu' },
];

const harborNumbers = Array.from({ length: 24 }, (_, index) => String(index + 1));
harborNumbers[7] = '8D';
harborNumbers[11] = '12A';
harborNumbers[23] = '306';
const harbor: UnitSeed[] = harborNumbers.map((number, index) => ({
  number,
  occupied: index < 20 || index >= 22,
  rent: index === 23 ? 2240 : 1750,
  ...(number === '12A' ? { tenant: 'Marcus Okafor', email: 'marcus.okafor@example.com' } : {}),
  ...(number === '5' ? { tenant: 'Sofia Nguyen', email: 'sofia.nguyen@example.com' } : {}),
  ...(number === '22' ? { rooms: { bedrooms: 1, bathrooms: 1, squareFeet: 690 } } : {}),
  ...(number === '306' ? { tenant: 'Mina Patel', email: 'mina.patel@example.com' } : {}),
}));
const cedar: UnitSeed[] = Array.from({ length: 8 }, (_, index) => ({
  number: `Townhome ${index + 1}`,
  occupied: index < 7,
  rent: 1650,
  ...(index === 6 ? { tenant: 'Lena Castillo', email: 'lena.castillo@example.com' } : {}),
}));
const elm: UnitSeed[] = [
  {
    number: 'Whole property',
    occupied: true,
    rent: 1690,
    tenant: 'Sam Wilson',
    email: 'sam.wilson@example.com',
  },
];

const properties = [
  {
    slug: 'maple',
    name: 'Maple Court',
    type: 'MULTI_UNIT',
    street: '214 Maple Ave',
    postalCode: '78704',
    yearBuilt: 1998,
    units: maple,
  },
  {
    slug: 'harbor',
    name: 'Harbor View Lofts',
    type: 'MULTI_UNIT',
    street: '80 Harbor St',
    postalCode: '78701',
    units: harbor,
  },
  {
    slug: 'cedar',
    name: 'Cedar Row Townhomes',
    type: 'MULTI_UNIT',
    street: '9 Cedar Row',
    postalCode: '78702',
    units: cedar,
  },
  {
    slug: 'elm',
    name: '18 Elm Street',
    type: 'SINGLE_UNIT',
    street: '18 Elm St',
    postalCode: '78745',
    units: elm,
  },
] as const;

/** What each property cost, and the building without the land. Nobody has said that of Elm Street yet. */
const financing = {
  maple: { purchasePrice: 2830000, downPayment: 2221000, loanAmount: 609000, buildingValue: 2260000 },
  harbor: { purchasePrice: 4790000, downPayment: 3910000, loanAmount: 880000, buildingValue: 3830000 },
  cedar: { purchasePrice: 1470000, downPayment: 1233000, loanAmount: 237000, buildingValue: 1175000 },
  elm: { purchasePrice: 413000, downPayment: 329500, loanAmount: 83500 },
};

/** What each of them is worth by now, and what it was worth a year before that. */
const values = {
  maple: [3010000, 3120000],
  harbor: [5010000, 5180000],
  cedar: [1530000, 1575000],
  elm: [437000, 452000],
};

/** What the loan of each property costs a month, how that comes about, and how many months ago it began. */
const mortgages = {
  maple: { lender: 'Lone Oak Bank', monthlyPayment: 3000, loanAmount: 609000, interestRate: 4.25, began: 57 },
  harbor: { lender: 'Harbor Mutual', monthlyPayment: 5000, loanAmount: 880000, interestRate: 5.5, began: 40 },
  cedar: { lender: 'Lone Oak Bank', monthlyPayment: 1500, loanAmount: 237000, interestRate: 6.5, began: 28 },
  elm: { lender: 'Bluebonnet Credit Union', monthlyPayment: 400, loanAmount: 83500, interestRate: 4, began: 81 },
};

/** What each property costs a month. */
const monthly: Record<string, Partial<Record<ExpenseCategory, number>>> = {
  maple: { TAXES: 2600, INSURANCE: 950, REPAIRS: 1400, MANAGEMENT: 1250, UTILITIES: 1050, CLEANING: 750 },
  harbor: { TAXES: 5200, INSURANCE: 1750, REPAIRS: 2600, MANAGEMENT: 2300, UTILITIES: 1900, CLEANING: 1400 },
  cedar: { TAXES: 1400, INSURANCE: 520, REPAIRS: 800, MANAGEMENT: 700, UTILITIES: 550, CLEANING: 430 },
  elm: { TAXES: 350, INSURANCE: 140, REPAIRS: 220, MANAGEMENT: 180, UTILITIES: 160, HOA: 120 },
};
/** Some of that repeats by itself, and somebody sends the bill. */
const repeating: Partial<Record<ExpenseCategory, string>> = {
  INSURANCE: 'Lone Oak Insurance',
  HOA: 'Elm Street Association',
};

/** Three tenants owe last month's rent as well. These, and Alex, have yet to pay this month's. */
const twoMonthsBehind = ['cedar-2', 'harbor-9', 'maple-8'];
const notPaidYet = ['cedar-5', 'elm-1', 'harbor-3', 'harbor-14', 'harbor-17'];

const alexLease = 'seed-lease-maple-11';
const alexTenant = 'seed-tenant-maple-11';
const samLease = 'seed-lease-maple-6';
const alexTerm = (days: SampleDays) => ({ startDate: days.first(-10), endDate: days.last(1) });

const written = (date: Date, options: Intl.DateTimeFormatOptions) =>
  date.toLocaleDateString('en-US', { ...options, timeZone: 'UTC' });
const shortDate = (date: Date) =>
  written(date, { month: 'short', day: 'numeric', year: 'numeric' });

/** Repairs from the last week, each with a photo. */
const sampleRepairs = (days: SampleDays) =>
  [
    {
      hue: 'blue',
      request: {
        id: 'seed-request-maple-4b',
        propertyId: 'seed-property-maple',
        unitId: 'seed-unit-maple-11',
        tenantId: alexTenant,
        title: 'Kitchen sink leak',
        priority: 'URGENT',
        status: 'NEW',
        createdAt: days.ago(2, '08:00'),
      },
    },
    {
      hue: 'sun',
      request: {
        id: 'seed-maint-light',
        propertyId: 'seed-property-elm',
        unitId: 'seed-unit-elm-1',
        title: 'Hallway light flickering',
        priority: 'NORMAL',
        status: 'NEW',
        createdAt: days.ago(3, '09:00'),
      },
    },
    {
      hue: 'grape',
      request: {
        id: 'seed-maint-window',
        propertyId: 'seed-property-harbor',
        unitId: 'seed-unit-harbor-12',
        title: 'Window latch loose',
        priority: 'NORMAL',
        status: 'ASSIGNED',
        vendorId: 'seed-vendor-northstar',
        vendorName: 'Northstar Repairs',
        createdAt: days.ago(5, '10:00'),
      },
    },
    {
      hue: 'aqua',
      request: {
        id: 'seed-maint-ac',
        propertyId: 'seed-property-cedar',
        unitId: 'seed-unit-cedar-3',
        title: 'AC not cooling',
        priority: 'HIGH',
        status: 'IN_PROGRESS',
        vendorId: 'seed-vendor-brightline',
        vendorName: 'Brightline HVAC',
        createdAt: days.ago(6, '12:00'),
      },
    },
    {
      hue: 'coral',
      request: {
        id: 'seed-maint-tile',
        propertyId: 'seed-property-maple',
        unitId: 'seed-unit-maple-6',
        title: 'Bathroom tile repair',
        priority: 'NORMAL',
        status: 'IN_PROGRESS',
        vendorId: 'seed-vendor-northstar',
        vendorName: 'Northstar Repairs',
        createdAt: days.ago(7, '13:00'),
      },
    },
    {
      hue: 'mint',
      request: {
        id: 'seed-maint-lock',
        propertyId: 'seed-property-harbor',
        unitId: 'seed-unit-harbor-8',
        title: 'Entry door lock replaced',
        priority: 'NORMAL',
        status: 'DONE',
        vendorId: 'seed-vendor-keyline',
        vendorName: 'Keyline Services',
        createdAt: days.ago(8, '09:00'),
        completedAt: days.ago(4, '12:00'),
      },
    },
  ] as const;

/** What some of the homes needed, besides what is spent on all of a property every month. */
const sampleCosts = (days: SampleDays) => [
  {
    ...{ home: 'maple-11', category: 'REPAIRS' as const, amount: 185, on: days.ago(96) },
    ...{ vendor: 'Northstar Repairs', description: 'New garbage disposal' },
  },
  {
    ...{ home: 'maple-11', category: 'SUPPLIES' as const, amount: 48.6, on: days.ago(41) },
    description: 'Smoke alarms',
  },
  {
    ...{ home: 'maple-7', category: 'CLEANING' as const, amount: 260, on: days.ago(33) },
    description: 'Cleaning after move-out',
  },
  {
    ...{ home: 'harbor-8', category: 'REPAIRS' as const, amount: 210, on: days.ago(4) },
    ...{ vendor: 'Keyline Services', description: 'Entry door lock replaced' },
  },
];

/** What comes in besides the rent: from the laundry room of the lofts, and once for an application. */
const laundry = [318, 296, 341, 327, 305, 352, 338, 361, 329, 344, 312, 335];
const sampleIncome = (days: SampleDays) => [
  ...laundry.map((amount, index) => ({
    ...{ place: 'harbor', category: 'LAUNDRY' as const, amount },
    ...{ on: days.past(days.months[index], 8), payer: null, description: 'Coins' },
  })),
  {
    ...{ place: 'maple-7', category: 'FEES' as const, amount: 45, on: days.ago(7) },
    ...{ payer: 'Olivia Reed', description: 'Application fee' },
  },
];
/** Some of it repeats by itself: somebody next door has a parking space, or a garage. */
const returningIncome = (days: SampleDays) => [
  {
    ...{ place: 'maple', category: 'PARKING' as const, amount: 120 },
    ...{ payer: 'Sunrise Bakery', description: 'Space 9' },
    ...{ everyMonths: 1, startsOn: days.before(days.first(-11), -4), endsOn: null },
  },
  {
    ...{ place: 'cedar-4', category: 'STORAGE' as const, amount: 240 },
    ...{ payer: 'Nadia Brandt', description: 'Garage' },
    ...{ everyMonths: 3, startsOn: days.before(days.first(-10), -4), endsOn: null },
  },
];

/** Two of the homes that are free have a page for everybody. */
const sampleListings = (days: SampleDays) => [
  {
    unitId: 'seed-unit-maple-7',
    slug: '2-bed-apartment-in-austin-m3ka',
    since: days.ago(16, '10:00'),
    says: {
      deposit: 1600,
      moveInFee: 150,
      pets: 'CATS',
      text: 'Third floor, with morning light in the living room and a kitchen big enough for a table.\n\nThe laundry is in the home, and one parking space comes with it. South Congress is a ten-minute walk away.',
    },
    photos: ['seed-doc-unit-3a-living', 'seed-doc-unit-3a-kitchen', 'seed-doc-unit-3a-bedroom', 'seed-doc-maple-cover', 'seed-doc-maple-lobby'],
    questions: [
      {
        id: 'seed-question-rohan',
        name: 'Rohan Das',
        email: 'rohan.das@example.com',
        text: 'Could I see the apartment on Saturday?',
        createdAt: days.ago(6, '09:30'),
        answeredAt: days.ago(5, '11:00'),
      },
    ],
  },
  {
    unitId: 'seed-unit-harbor-22',
    slug: '1-bed-apartment-in-austin-h7vq',
    since: days.ago(4, '16:00'),
    says: {
      deposit: 1750,
      freeOn: days.first(1),
      pets: 'BOTH',
      text: 'A corner loft on the sixth floor, with tall windows on two sides.\n\nThe gym and the roof deck are open every day.',
    },
    photos: ['seed-doc-harbor-22-living', 'seed-doc-harbor-22-kitchen', 'seed-doc-harbor-22-bedroom', 'seed-doc-harbor-cover'],
    questions: [
      {
        id: 'seed-question-grace',
        name: 'Grace Turner',
        email: 'grace.turner@example.com',
        phone: '(512) 555-0188',
        text: 'Is the gym open in the evening, and does a parking space come with it?',
        createdAt: days.ago(1, '18:20'),
      },
    ],
  },
] as const;

type SampleFile = Omit<
  Prisma.DocumentCreateManyInput,
  'organizationId' | 'storageKey' | 'sizeBytes'
> & { id: string; mimeType: string; body: Uint8Array };

/** The files behind the sample documents and photos. */
async function sampleFiles(days: SampleDays): Promise<SampleFile[]> {
  const { startDate, endDate } = alexTerm(days);
  const checked = days.before(startDate, 11, '11:00');
  const image = (scene: SceneName, hue: Hue) => ({
    kind: 'PHOTO' as const,
    mimeType: 'image/png',
    body: picturePng(scene, hue),
  });
  const rooms = (id: string, unitId: string, hue: Hue) =>
    (['living', 'kitchen', 'bedroom'] as const).map((room, index) => ({
      id: `${id}-${room}`,
      unitId,
      name: `${room}.png`,
      ...image(room, hue),
      isCover: index === 0,
      sortOrder: index,
      createdAt: days.ago(20, '12:00'),
    }));
  return [
    {
      id: 'seed-doc-alex-lease',
      leaseId: alexLease,
      kind: 'LEASE',
      name: 'Signed lease agreement.pdf',
      mimeType: 'application/pdf',
      body: buildLeasePdf([
        `Lease: ${alexLease}`,
        'Premises: Maple Court - Unit 4B',
        'Tenants: Alex Rivera',
        `Term: ${shortDate(startDate)} - ${shortDate(endDate)}`,
        'Monthly rent: $1850 - Deposit: $1850',
        'Signed electronically via RocketRental (mock e-signature).',
        'Signer: Alex Rivera - signed',
      ]),
      createdAt: days.before(startDate, 7, '17:42'),
    },
    {
      id: 'seed-doc-alex-inspection',
      leaseId: alexLease,
      kind: 'INSPECTION',
      name: 'Move-in inspection.pdf',
      mimeType: 'application/pdf',
      body: buildLeasePdf([
        'Move-in inspection report',
        'Premises: Maple Court - Unit 4B',
        `Inspected: ${shortDate(startDate)}`,
        'Kitchen: good. Bathroom: good. Floors: minor scuff near entry.',
      ]),
      createdAt: days.before(startDate, 0, '16:00'),
    },
    {
      id: 'seed-doc-alex-id',
      leaseId: alexLease,
      kind: 'ID',
      name: 'Photo ID.pdf',
      mimeType: 'application/pdf',
      body: buildLeasePdf([
        'Photo ID on file',
        'Tenant: Alex Rivera',
        `Verified ${shortDate(checked)}`,
      ]),
      createdAt: checked,
    },
    {
      id: 'seed-doc-maple-receipt',
      expenseId: `seed-expense-maple-repairs-${days.month(-1)}`,
      kind: 'RECEIPT',
      name: 'Northstar Repairs receipt.pdf',
      mimeType: 'application/pdf',
      body: await receiptPdf({
        from: 'Northstar Repairs',
        home: 'Maple Court',
        what: 'Monthly repairs',
        cents: Math.round(monthly.maple.REPAIRS! * 100),
        on: days.before(days.first(-1), -2),
      }),
      createdAt: days.before(days.first(-1), -2, '15:20'),
    },
    {
      id: 'seed-doc-maple-cover',
      propertyId: 'seed-property-maple',
      name: 'maple-court-front.png',
      ...image('apartment', 'blue'),
      isCover: true,
      caption: 'Maple Court street view',
      createdAt: days.before(startDate, 183, '12:00'),
    },
    {
      id: 'seed-doc-maple-lobby',
      propertyId: 'seed-property-maple',
      name: 'maple-court-lobby.png',
      ...image('entry', 'blue'),
      caption: 'Lobby',
      createdAt: days.before(startDate, 182, '12:00'),
    },
    {
      id: 'seed-doc-unit-4b-photo',
      unitId: 'seed-unit-maple-11',
      name: 'unit-4b-living-room.png',
      ...image('living', 'mint'),
      isCover: true,
      caption: 'Living room',
      createdAt: days.before(startDate, 16, '12:00'),
    },
    ...rooms('seed-doc-unit-3a', 'seed-unit-maple-7', 'coral'),
    {
      id: 'seed-doc-harbor-cover',
      propertyId: 'seed-property-harbor',
      name: 'harbor-view-lofts.png',
      ...image('apartment', 'aqua'),
      isCover: true,
      createdAt: days.ago(20, '11:00'),
    },
    ...rooms('seed-doc-harbor-22', 'seed-unit-harbor-22', 'grape'),
    ...sampleRepairs(days).map(({ hue, request: { id, unitId, createdAt } }) => ({
      id: `${id}-photo`,
      unitId,
      name: `${id}.png`,
      ...image('repair', hue),
      createdAt,
    })),
  ];
}

/** The copies of the photos that everybody sees, and what the database knows of them. */
async function sampleCopies(days: SampleDays, files: SampleFile[], storage: StorageAdapter) {
  const copies: Prisma.ListingPhotoCreateManyListingInput[] = [];
  for (const { photos } of sampleListings(days))
    for (const [position, documentId] of photos.entries()) {
      const id = `${documentId}-copy`;
      const { body } = files.find((file) => file.id === documentId)!;
      const [large, small] = (await webPictures(body, Object.values(PHOTO_WIDTHS)))!;
      for (const [size, picture] of Object.entries({ large, small }))
        await storage.put(photoKey(organizationId, id, size as PhotoSize), picture!.body, 'image/jpeg');
      copies.push({ id, documentId, position, width: large!.width, height: large!.height });
    }
  return copies;
}
type SampleCopy = Awaited<ReturnType<typeof sampleCopies>>[number];

async function main() {
  // Sample data that is there already is left as it is, with the days it was made for.
  const earlier = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: { createdAt: true },
  });
  const days = sampleDays(earlier?.createdAt ?? new Date());
  const files = await sampleFiles(days);
  const storage = createStorageAdapter(process.env);
  for (const { id, body, mimeType } of files) await storage.put(`seed/${id}`, body, mimeType);
  const copies = await sampleCopies(days, files, storage);
  if (!earlier) {
    await prisma.$transaction((tx) => createSample(tx, days, files, copies), {
      maxWait: 10_000,
      timeout: 120_000,
    });
    const jordan = { organizationId, id: 'seed-jordan-mills', name: 'Jordan Mills' };
    await fillCompany(jordan, { client: prisma, storage });
    // Alex and the landlord went through the home a day after the lease began.
    await fillCondition(
      {
        leaseId: 'seed-lease-maple-11',
        at: 'MOVE_IN',
        on: days.before(alexTerm(days).startDate, -1, '15:20'),
        confirmed: ['LANDLORD', 'TENANT'],
        hue: 'mint',
      },
      jordan,
      { client: prisma, storage },
    );
    await fillMessages(sampleMessages(days), jordan, { client: prisma, storage });
    await fillRules(
      planRules({ propertyId: 'seed-property-maple', leaseId: alexLease }, days.ago(0)),
      jordan,
      { client: prisma, storage },
    );
  }

  await ensureStandardTemplate(organizationId, prisma);
  await setConnections();
  if (seedDemoPasswords)
    for (const [id, password] of Object.entries(demoPasswords))
      await prisma.user.updateMany({
        where: { id, organizationId },
        data: { passwordHash: await hashPassword(password) },
      });
  console.log(
    earlier
      ? `The sample data from ${written(earlier.createdAt, { month: 'long', year: 'numeric' })} is still there. To start over, delete it first: npm run db:reset, or scripts\\start.ps1 -ResetDatabase.`
      : 'Seeded 4 properties, 45 units, 41 occupied leases, 2 listings, 4 applications, charges, payments and property payouts.',
  );
}

async function createSample(
  tx: Prisma.TransactionClient,
  days: SampleDays,
  files: SampleFile[],
  copies: SampleCopy[],
) {
  await tx.organization.create({
    data: {
      id: organizationId,
      name: company,
      listingSlug: slugOf(company),
      minIncomeTimes: 3,
      minCreditScore: 650,
    },
  });
  await tx.user.createMany({
    data: [
      {
        id: 'seed-jordan-mills',
        organizationId,
        email: 'jordan.mills@rocketrental.example',
        name: 'Jordan Mills',
        phone: '(512) 555-0100',
        role: 'MANAGER',
      },
      {
        id: 'seed-robin-hale',
        organizationId,
        email: 'robin.hale@rocketrental.example',
        name: 'Robin Hale',
        phone: '(512) 555-0101',
        role: 'HELPER',
        areas: ['REPAIRS'],
      },
      {
        id: 'seed-alex-rivera',
        organizationId,
        email: 'alex.rivera@email.com',
        name: 'Alex Rivera',
        role: 'TENANT',
      },
      {
        id: 'seed-harbor-owner',
        organizationId,
        email: 'owner@harborholdings.example',
        name: 'Harbor Holdings LLC',
        role: 'OWNER',
      },
    ],
  });

  const units: Prisma.UnitCreateManyInput[] = [];
  const tenants: Prisma.TenantCreateManyInput[] = [];
  const leases: Prisma.LeaseCreateManyInput[] = [];
  const members: Prisma.LeaseTenantCreateManyInput[] = [];
  const charges: Prisma.ChargeCreateManyInput[] = [];
  const payments: Prisma.PaymentCreateManyInput[] = [];
  const methods: Prisma.PaymentMethodCreateManyInput[] = [];
  const expenses: Prisma.ExpenseCreateManyInput[] = [];
  for (const { slug, units: homes, ...property } of properties) {
    const propertyId = `seed-property-${slug}`;
    const { began, ...mortgage } = mortgages[slug];
    await tx.property.create({
      data: {
        id: propertyId,
        organizationId,
        ownerId: 'seed-harbor-owner',
        city: 'Austin',
        state: 'TX',
        ...property,
        ...financing[slug],
        ...('buildingValue' in financing[slug] && { rentedSince: days.first(-began) }),
      },
    });
    await tx.mortgage.create({
      data: {
        id: `seed-mortgage-${slug}`,
        organizationId,
        propertyId,
        ...mortgage,
        firstPaymentOn: days.first(-began),
      },
    });
    const [before, now] = values[slug];
    await tx.propertyValue.createMany({
      data: [
        { amount: before, valuedOn: days.first(-13), source: 'Own estimate' },
        { amount: now, valuedOn: days.first(-1), source: slug === 'elm' ? 'Own estimate' : 'Appraisal' },
      ].map((value, index) => ({
        ...{ id: `seed-value-${slug}-${index + 1}`, organizationId, propertyId, ...value },
      })),
    });
    for (const [index, item] of homes.entries()) {
      const unitId = `seed-unit-${slug}-${index + 1}`;
      units.push({
        id: unitId,
        organizationId,
        propertyId,
        number: item.number,
        status: item.occupied ? 'OCCUPIED' : 'VACANT',
        listedRent: item.rent,
        marketRent: item.rent + (index % 3 === 0 ? 75 : index % 3 === 1 ? 0 : -50),
        floor: floorFor(slug, item.number, index),
        amenities: amenitiesByProperty[slug] ?? [],
        isImplicit: property.type === 'SINGLE_UNIT',
        ...item.rooms,
      });
      if (!item.occupied) continue;

      const home = `${slug}-${index + 1}`;
      const tenantId = `seed-tenant-${home}`;
      const name = item.tenant ?? residentNames[residentCursor++ % residentNames.length]!;
      const contact = contactFor(name, residentCursor + index);
      const emergency = emergencyContacts[name];
      tenants.push({
        id: tenantId,
        organizationId,
        name,
        email: item.email ?? contact.email,
        phone: contact.phone,
        userId: tenantId === alexTenant ? 'seed-alex-rivera' : null,
        emergencyContactName: emergency?.[0],
        emergencyContactPhone: emergency?.[1],
        emergencyContactRelationship: emergency?.[2],
      });

      const leaseId = `seed-lease-${home}`;
      const { startDate, endDate } =
        leaseId === alexLease ? alexTerm(days) : days.term(leases.length);
      members.push({ leaseId, tenantId, organizationId, isPrimary: true });
      leases.push({
        id: leaseId,
        organizationId,
        unitId,
        startDate,
        endDate,
        monthlyRent: item.rent,
        deposit: item.rent,
        lateFee: 75,
        graceDays: 5,
        status: 'ACTIVE',
        eSignStatus: 'SIGNED',
        signedAt: days.before(startDate, 7),
        createdAt: days.before(startDate, 11),
        occupants: leaseId === alexLease ? 'Casey Rivera' : null,
        ...(leaseId === samLease ? { noticeGivenAt: days.ago(12), moveOutDate: days.last(1) } : {}),
      });
      const saved = { organizationId, tenantId, provider: 'mock' };
      if (notPaidYet.includes(home) || leaseId === alexLease)
        methods.push({
          ...saved,
          id: `seed-method-${leaseId}`,
          providerToken: `pm_seed_${leaseId}`,
          type: 'ach',
          last4: '4082',
        });
      if (leaseId === alexLease)
        methods.push({
          ...saved,
          id: `seed-method-${leaseId}-card`,
          providerToken: `pm_seed_${leaseId}-card`,
          type: 'card',
          last4: '4242',
          funding: 'credit',
        });

      const owed = twoMonthsBehind.includes(home)
        ? 2
        : notPaidYet.includes(home) || leaseId === alexLease
          ? 1
          : 0;
      for (const month of days.months.filter((key) => key >= monthKey(startDate))) {
        const dueDate = days.past(month, 1)!;
        charges.push({
          id: `seed-charge-${leaseId}-${month}`,
          organizationId,
          leaseId,
          kind: 'RENT',
          amount: item.rent,
          dueDate,
          description: rentKey(leaseId, month),
          createdAt: dueDate,
        });
        const paidAt = month > days.month(-owed) ? null : days.past(month, 1 + (index % 5));
        if (paidAt)
          payments.push({
            id: `seed-payment-${leaseId}-${month}`,
            organizationId,
            leaseId,
            amount: item.rent,
            status: 'SUCCEEDED',
            providerReference: `seed:${leaseId}:${month}`,
            paidAt,
            createdAt: paidAt,
          });
      }
    }
    // The same months as the rent, so that Returns compares like with like.
    for (const [name, amount] of Object.entries(monthly[slug]!)) {
      const category = name as ExpenseCategory;
      const vendor = repeating[category];
      const cost = { organizationId, propertyId, category, amount, vendor };
      const repeatingCostId = vendor && `seed-repeating-${slug}-${name.toLowerCase()}`;
      const third = (offset: number) => days.before(days.first(offset), -2);
      if (repeatingCostId)
        await tx.repeatingCost.create({
          data: {
            ...cost,
            id: repeatingCostId,
            everyMonths: 1,
            startsOn: third(-11),
            nextOn: third(days.past(days.month(0), 3) ? 1 : 0),
          },
        });
      for (const month of days.months) {
        const occurredOn = days.past(month, 3);
        if (occurredOn)
          expenses.push({
            ...cost,
            id: `seed-expense-${slug}-${name.toLowerCase()}-${month}`,
            repeatingCostId,
            occurredOn,
          });
      }
    }
  }
  for (const [index, { home, on: occurredOn, ...cost }] of sampleCosts(days).entries())
    expenses.push({
      ...{ id: `seed-expense-${home}-${index + 1}`, organizationId, occurredOn, ...cost },
      ...{ propertyId: `seed-property-${home.split('-')[0]}`, unitId: `seed-unit-${home}` },
    });
  await tx.unit.createMany({ data: units });
  await tx.tenant.createMany({ data: tenants });
  await tx.lease.createMany({ data: leases });
  await tx.leaseTenant.createMany({ data: members });
  await tx.charge.createMany({ data: charges });
  await tx.payment.createMany({ data: payments });
  await tx.paymentMethod.createMany({ data: methods });
  await tx.expense.createMany({ data: expenses });
  const income: Prisma.OtherIncomeCreateManyInput[] = [];
  /** A property, or one of its homes. */
  const at = (place: string) => ({
    ...{ organizationId, propertyId: `seed-property-${place.split('-')[0]}` },
    unitId: place.includes('-') ? `seed-unit-${place}` : null,
  });
  for (const [index, { place, on: receivedOn, ...entry }] of sampleIncome(days).entries())
    if (receivedOn)
      income.push({ id: `seed-income-${place}-${index + 1}`, ...at(place), ...entry, receivedOn });
  for (const { place, ...entry } of returningIncome(days)) {
    const [id, today] = [`seed-returning-${place}`, days.ago(0)];
    const { everyMonths, startsOn, endsOn, ...each } = entry;
    await tx.repeatingIncome.create({
      data: { id, ...at(place), ...entry, nextOn: nextDue(entry, today) },
    });
    for (const receivedOn of daysDue({ everyMonths, startsOn, endsOn }, startsOn, today))
      income.push({
        ...{ id: `${id}-${monthKey(receivedOn)}`, ...at(place), ...each },
        ...{ repeatingIncomeId: id, receivedOn },
      });
  }
  await tx.otherIncome.createMany({ data: income });
  const lastMonth = days.month(-1);
  // The owner of the small house got a check, less a fee.
  const byCheck = {
    provider: 'manual',
    amount: 850,
    keptAmount: 150,
    sentOn: days.past(lastMonth, 18),
    paidWith: 'CHECK' as const,
    checkNumber: '2051',
    note: 'Less my fee',
  };
  await tx.payout.createMany({
    data: properties.map(({ slug }) => ({
      id: `seed-payout-seed-property-${slug}-${lastMonth}`,
      organizationId,
      propertyId: `seed-property-${slug}`,
      month: lastMonth,
      providerReference: `seed:payout:seed-property-${slug}:${lastMonth}`,
      status: 'paid',
      ...(slug === 'elm'
        ? byCheck
        : { provider: 'mock', amount: 1000, arrivalDate: days.past(lastMonth, 18) }),
    })),
  });

  await createApplications(tx, days);
  await createHistory(tx, days);

  await tx.document.createMany({
    data: files.map(({ body, ...file }) => ({
      ...file,
      organizationId,
      storageKey: `seed/${file.id}`,
      sizeBytes: body.byteLength,
    })),
  });
  for (const { unitId, slug, since, says, photos, questions } of sampleListings(days))
    await tx.listing.create({
      data: {
        ...says,
        id: `seed-listing-${slug}`,
        organizationId,
        unitId,
        slug,
        openSince: since,
        openedById: 'seed-jordan-mills',
        phone: '(512) 555-0100',
        createdAt: since,
        photos: {
          createMany: {
            data: copies.filter(({ documentId }) => photos.some((id) => id === documentId)),
          },
        },
        questions: { createMany: { data: [...questions] } },
      },
    });
  await tx.vendor.createMany({
    data: [
      {
        ...{ id: 'seed-vendor-northstar', name: 'Northstar Repairs', trade: 'General repairs' },
        ...{ phone: '(512) 555-0151', email: 'office@northstar.example' },
      },
      {
        ...{ id: 'seed-vendor-brightline', name: 'Brightline HVAC', trade: 'Heating and cooling' },
        ...{ phone: '(512) 555-0152', email: 'service@brightline.example' },
      },
      {
        ...{ id: 'seed-vendor-keyline', name: 'Keyline Services', trade: 'Locks and doors' },
        ...{ phone: '(512) 555-0153', email: null },
      },
    ].map((vendor) => ({ ...vendor, organizationId })),
  });
  for (const { request } of sampleRepairs(days)) {
    const photo = files.find((file) => file.id === `${request.id}-photo`)!;
    await tx.maintenanceRequest.create({
      data: {
        ...request,
        organizationId,
        photos: {
          create: {
            id: `${request.id}-attachment`,
            documentId: photo.id,
            storageKey: `seed/${photo.id}`,
            sizeBytes: photo.body.byteLength,
            mimeType: photo.mimeType,
            createdAt: request.createdAt,
          },
        },
      },
    });
  }
}

async function setConnections() {
  const connections = [
    {
      kind: 'PAYMENTS' as const,
      provider: 'mock',
      status: 'CONNECTED' as const,
      settings: { mode: 'development' },
    },
    {
      kind: 'PAYMENTS' as const,
      provider: 'settings',
      status: 'DISCONNECTED' as const,
      settings: { takesCards: true, passProcessingFees: true },
    },
    {
      kind: 'SCREENING' as const,
      provider: 'transunion',
      status: 'CONNECTED' as const,
      settings: { product: 'SmartMove' },
    },
    {
      kind: 'COMPS' as const,
      provider: 'rentrange',
      status: 'DISCONNECTED' as const,
      settings: {},
    },
    {
      kind: 'EMAIL' as const,
      provider: 'mock',
      status: 'CONNECTED' as const,
      settings: { mode: 'sandbox' },
    },
  ];
  for (const connection of connections) {
    await prisma.providerConnection.upsert({
      where: {
        organizationId_kind_provider: {
          organizationId,
          kind: connection.kind,
          provider: connection.provider,
        },
      },
      update: { status: connection.status, settings: connection.settings },
      create: { organizationId, ...connection },
    });
  }
}

async function createApplications(tx: Prisma.TransactionClient, days: SampleDays) {
  const applicants = [
    {
      id: 'olivia',
      name: 'Olivia Reed',
      unitId: 'seed-unit-maple-7',
      status: 'REVIEW',
      appliedAt: days.ago(7),
      income: 7_200,
      report: { id: 'SM-48291', status: 'complete', score: 742 },
    },
    {
      id: 'marcus',
      name: 'Marcus Bell',
      unitId: 'seed-unit-harbor-21',
      status: 'SCREENING',
      appliedAt: days.ago(5),
      income: 6_150,
      report: { id: 'SM-48292', status: 'pending', score: null },
    },
    {
      id: 'nina',
      name: 'Nina Park',
      unitId: 'seed-unit-cedar-8',
      status: 'REVIEW',
      appliedAt: days.ago(6),
      income: 6_900,
      report: { id: 'SM-48293', status: 'complete', score: null },
    },
    {
      id: 'rohan',
      name: 'Rohan Das',
      unitId: 'seed-unit-maple-7',
      status: 'SUBMITTED',
      appliedAt: days.ago(4),
      income: 5_400,
      report: null,
    },
  ] as const;
  for (const [index, applicant] of applicants.entries()) {
    const { id, name, unitId, status, appliedAt, income, report } = applicant;
    const { email, phone } = contactFor(name, 60 + index);
    await tx.application.create({
      data: {
        id: `seed-application-${id}`,
        organizationId,
        applicantName: name,
        applicantEmail: email,
        phone,
        monthlyIncome: income,
        moveInDate: days.first(1),
        unitId,
        status,
        appliedAt,
        ...(report && {
          consents: {
            create: {
              provider: 'transunion',
              consentedAt: appliedAt,
              consentVersion: 'demo-2026',
            },
          },
          reports: {
            create: {
              provider: 'transunion',
              providerReference: report.id,
              status: report.status,
              summary: report.score
                ? {
                    ...{ creditScore: report.score, background: 'clear', eviction: 'clear' },
                    ...sandboxReport(days.ago(3)),
                  }
                : undefined,
              completedAt: report.status === 'complete' ? days.ago(3) : null,
            },
          },
        }),
      },
    });
  }
}

/** What Alex and the landlord wrote each other lately, and what went to everybody in the building. */
const sampleMessages = (days: SampleDays): SampleMessage[] => [
  {
    to: { tenant: alexTenant },
    asks: true,
    text: 'Hi Jordan, is the parking spot next to mine free? Casey has a car now.',
    photo: { name: 'Parking.png', scene: 'parking', hue: 'mint' },
    at: days.ago(6, '17:42'),
    seen: true,
  },
  {
    to: { tenant: alexTenant },
    text: 'It is. I’ve put you down for it, and the permit is in your mailbox.',
    at: days.ago(5, '09:05'),
    seen: true,
  },
  {
    to: { tenant: alexTenant },
    asks: true,
    text: 'Got it, thank you!',
    at: days.ago(5, '12:31'),
    seen: true,
  },
  {
    to: { tenant: 'seed-tenant-maple-4' },
    text: 'Your new blinds are here. Is Friday morning a good time to put them up?',
    at: days.ago(3, '15:10'),
  },
  {
    to: { building: 'seed-property-maple' },
    text: 'The water will be off on Thursday from 10 to 12 while the main valve is replaced. Sorry for the trouble!',
    at: days.ago(1, '09:20'),
    seen: [alexTenant],
  },
  {
    to: { tenant: alexTenant },
    asks: true,
    text: 'Thanks for letting me know. Will it be back by noon? I have guests for lunch.',
    at: days.ago(1, '12:05'),
  },
];

/** What happened on the two leases that people look at first. */
async function createHistory(tx: Prisma.TransactionClient, days: SampleDays) {
  const { startDate } = alexTerm(days);
  const signed = days.before(startDate, 7, '17:42');
  const noticeGiven = days.ago(12, '13:00');
  const movingOut = days.last(1);
  await tx.leaseEvent.createMany({
    data: [
      {
        id: 'seed-event-alex-1',
        organizationId,
        leaseId: alexLease,
        kind: 'CREATED',
        message: 'Created from wizard',
        actorName: 'Jordan Mills',
        createdAt: days.before(startDate, 11, '10:00'),
      },
      {
        id: 'seed-event-alex-2',
        organizationId,
        leaseId: alexLease,
        kind: 'SENT',
        message: 'Sent to alex.rivera@email.com',
        tenantId: alexTenant,
        createdAt: days.before(startDate, 10, '09:00'),
      },
      {
        id: 'seed-event-alex-3',
        organizationId,
        leaseId: alexLease,
        kind: 'SIGNED',
        tenantId: alexTenant,
        createdAt: signed,
      },
      {
        id: 'seed-event-alex-4',
        organizationId,
        leaseId: alexLease,
        kind: 'COMPLETED',
        message: 'Signed lease agreement.pdf',
        createdAt: signed,
      },
      {
        id: 'seed-event-sam-notice',
        organizationId,
        leaseId: samLease,
        kind: 'NOTICE_GIVEN',
        message: `Planned move-out ${movingOut.toISOString().slice(0, 10)}`,
        actorName: 'Jordan Mills',
        createdAt: noticeGiven,
      },
    ],
  });
  const propertyId = 'seed-property-maple';
  await tx.note.createMany({
    data: [
      {
        id: 'seed-note-alex-1',
        tenantId: alexTenant,
        body: 'Asked about a second parking permit. Told him to email the request.',
        createdAt: days.ago(33, '15:30'),
      },
      {
        id: 'seed-note-alex-2',
        tenantId: alexTenant,
        body: 'Kitchen sink leak reported; plumber scheduled for this week.',
        createdAt: days.ago(1, '09:10'),
      },
      {
        id: 'seed-note-sam-1',
        tenantId: 'seed-tenant-maple-6',
        body: `Gave notice by email. Moving out ${written(movingOut, { month: 'long', day: 'numeric' })}.`,
        createdAt: noticeGiven,
      },
      {
        id: 'seed-note-lease-1',
        leaseId: alexLease,
        body: 'Pays by transfer on the 1st. Wants to talk about a two-year renewal in spring.',
        createdAt: days.ago(12, '16:05'),
      },
      {
        ...{ id: 'seed-note-home-1', propertyId, unitId: 'seed-unit-maple-11' },
        body: 'Water shut-off is behind the washer.\nFurnace filter: 16 × 25 × 1.',
        createdAt: days.ago(61, '11:20'),
      },
      {
        ...{ id: 'seed-note-building-1', propertyId },
        body: 'Boiler room key is in the lockbox by the back door.',
        createdAt: days.ago(80, '09:45'),
      },
    ].map((note) => ({ ...note, organizationId, authorName: 'Jordan Mills' })),
  });
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
