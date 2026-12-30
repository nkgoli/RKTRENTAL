import { leads, may, mayOpen, type Area, type Member } from '@/lib/auth/areas';
import type { IconName } from './Icons';

export type ManagerAction = {
  label: string;
  href: string;
  primary?: boolean;
  /** Stroked icon before the label; use `plus` for create actions instead of a typed "+". */
  icon?: 'plus' | 'arrow-right' | 'arrow-left' | 'download';
};

/** The four places of the app. Everything else is reached from one of them, or from the account. */
export type PlaceKey = 'today' | 'homes' | 'repairs' | 'money' | 'leasing';
export type Place = { key: PlaceKey; label: string; href: string; icon: IconName };
export const PLACES: Place[] = [
  { key: 'today', label: 'Today', href: '/dashboard', icon: 'today' },
  { key: 'homes', label: 'Homes', href: '/properties', icon: 'homes' },
  { key: 'money', label: 'Money', href: '/money', icon: 'money' },
  { key: 'leasing', label: 'Leasing', href: '/leasing', icon: 'leasing' },
];
const REPAIRS: Place = { key: 'repairs', label: 'Repairs', href: '/maintenance', icon: 'fix' };

/** The places somebody has. Repairs are one of them for whoever has no books to keep. */
export function placesOf(who: Member): Place[] {
  const own = PLACES.filter(({ href }) => mayOpen(who, href));
  return may(who, 'REPAIRS') && !may(who, 'MONEY')
    ? [...own.slice(0, 2), REPAIRS, ...own.slice(2)]
    : own;
}

export type ManagerPage = {
  label: string;
  href: string;
  icon: IconName;
  place: PlaceKey | 'account';
  /** Page heading when it differs from the label. */
  title?: string;
  actions?: ManagerAction[];
  /** What else somebody may type to find it. */
  words?: string;
  /** Stays reachable and titled, but is offered under another entry. */
  hidden?: boolean;
  /** Fills the frame by itself, like a place. */
  whole?: boolean;
};

export const MANAGER_PAGES: ManagerPage[] = [
  {
    label: 'Today',
    href: '/dashboard',
    icon: 'today',
    place: 'today',
    words: 'home dashboard',
    whole: true,
  },
  {
    label: 'Homes',
    href: '/properties',
    icon: 'homes',
    place: 'homes',
    words: 'properties units buildings',
    whole: true,
  },
  { label: 'Tenants', href: '/tenants', icon: 'tenants', place: 'homes', words: 'people renters' },
  {
    label: 'Messages',
    href: '/inbox',
    icon: 'mail',
    place: 'homes',
    words: 'inbox chat write text everyone announcement',
    whole: true,
  },
  {
    label: 'Payments',
    href: '/payments',
    icon: 'money',
    place: 'homes',
    words: 'open rent roll overdue late owner payouts',
  },
  {
    label: 'Repairs',
    href: '/maintenance',
    icon: 'fix',
    place: 'homes',
    words: 'maintenance open requests',
  },
  {
    label: 'Vendors',
    href: '/maintenance/vendors',
    icon: 'user',
    place: 'homes',
    actions: [
      { label: 'Add vendor', href: '/maintenance/vendors?add=1', primary: true, icon: 'plus' },
    ],
    words: 'contractors plumber electrician handyman repairs contacts',
  },
  { label: 'Files', href: '/documents', icon: 'file', place: 'homes', words: 'documents photos' },
  {
    label: 'Money',
    href: '/money',
    icon: 'money',
    place: 'money',
    words: 'income costs loans',
    whole: true,
  },
  {
    label: 'Returns',
    href: '/returns',
    icon: 'chart',
    place: 'money',
    title: 'Portfolio returns',
    words: 'expenses costs report export',
  },
  {
    label: 'ROI analysis',
    href: '/roi-analysis',
    icon: 'trend',
    place: 'money',
    words: 'returns cash flow what if',
  },
  {
    label: 'Taxes',
    href: '/taxes',
    icon: 'file',
    place: 'money',
    words: 'schedule e tax return depreciation mortgage interest 1098 receipts',
    whole: true,
  },
  {
    label: 'Leasing',
    href: '/leasing',
    icon: 'leasing',
    place: 'leasing',
    words: 'vacant renew',
    whole: true,
  },
  {
    label: 'Applications',
    href: '/applications',
    icon: 'form',
    place: 'leasing',
    words: 'applicants screening invitations',
  },
  {
    label: 'Leases',
    href: '/leases',
    icon: 'file',
    place: 'leasing',
    actions: [
      { label: 'New lease', href: '/leases/new', primary: true, icon: 'plus' },
      { label: 'Upload lease', href: '/properties?add=lease' },
    ],
  },
  {
    label: 'Templates',
    href: '/leases/templates',
    icon: 'file',
    place: 'leasing',
    words: 'lease states',
    whole: true,
  },
  {
    label: 'House rules',
    href: '/leases/rules',
    icon: 'list',
    place: 'leasing',
    words: 'regulations policies notice quiet hours parking trash',
    whole: true,
  },
  {
    label: 'Rent analysis',
    href: '/rent-analysis',
    icon: 'tag',
    place: 'leasing',
    words: 'market comps',
  },
  { label: 'Rent comps', href: '/rent-comps', icon: 'tag', place: 'leasing', hidden: true },
  {
    label: 'Company',
    href: '/company',
    icon: 'company',
    place: 'account',
    words: 'logo letterhead branding business name address phone email contact',
  },
  {
    label: 'Team',
    href: '/team',
    icon: 'tenants',
    place: 'account',
    actions: [{ label: 'Add person', href: '/team?add=1', primary: true, icon: 'plus' }],
    words: 'people helpers staff users access roles permissions logins',
  },
  {
    label: 'Owners',
    href: '/owners',
    icon: 'user',
    place: 'account',
    actions: [{ label: 'Add owner', href: '/owners?add=1', primary: true, icon: 'plus' }],
    words: 'people landlords',
  },
  {
    label: 'Reminders',
    href: '/notifications',
    icon: 'bell',
    place: 'account',
    words: 'overdue rent payment texts',
  },
  {
    label: 'Automatic emails',
    href: '/notifications/automatic',
    icon: 'mail',
    place: 'account',
    words: 'notices',
  },
  {
    label: 'Payment settings',
    href: '/payments/settings',
    icon: 'money',
    place: 'account',
    words: 'automatic late fees online stripe card fee bank',
  },
  {
    label: 'Connected services',
    href: '/integrations',
    icon: 'plug',
    place: 'account',
    words: 'integrations settings screening comps',
  },
  { label: 'All sections', href: '/more', icon: 'list', place: 'account', hidden: true },
];

type Addable = {
  key: string;
  label: string;
  href: string;
  icon: IconName;
  /** Whose it is to add. Homes are for whoever runs the company. */
  area?: Area;
};
/** What can be added from anywhere. Most of it opens beside the homes. */
export const ADD: Addable[] = [
  {
    key: 'payment',
    label: 'Payment',
    href: '/properties?add=payment',
    icon: 'money',
    area: 'MONEY',
  },
  { key: 'repair', label: 'Repair', href: '/properties?add=repair', icon: 'fix', area: 'REPAIRS' },
  { key: 'cost', label: 'Cost', href: '/money?add=cost', icon: 'file', area: 'MONEY' },
  {
    key: 'income',
    label: 'Other income',
    href: '/money?add=income',
    icon: 'tag',
    area: 'MONEY',
  },
  {
    key: 'tenant',
    label: 'Tenant',
    href: '/properties?add=tenants',
    icon: 'tenants',
    area: 'LEASING',
  },
  { key: 'lease', label: 'Lease', href: '/leases/new', icon: 'leasing', area: 'LEASING' },
  {
    key: 'upload',
    label: 'Upload lease',
    href: '/properties?add=lease',
    icon: 'upload',
    area: 'LEASING',
  },
  { key: 'home', label: 'Home', href: '/properties/new', icon: 'homes' },
];
export const addable = (who: Member): Addable[] =>
  ADD.filter(({ href, area }) => (area ? may(who, area) : mayOpen(who, href)));

/** The tenant's pages. Home leads to all of them. */
export const TENANT = {
  home: '/home',
  pay: '/pay',
  autopay: '/pay/autopay',
  methods: '/pay/methods',
  lease: '/lease',
  condition: '/condition',
  deposit: '/deposit',
  repairs: '/repairs',
  report: '/repairs/new',
  messages: '/messages',
} as const;

/** What the bar says on a tenant's page. On Home it says what their home is called. */
export function tenantTitle(pathname: string): string | null {
  const titles = [
    [TENANT.report, 'Report a repair'],
    [TENANT.repairs, 'Repairs'],
    [TENANT.lease, 'Lease'],
    [TENANT.condition, 'Condition'],
    [TENANT.deposit, 'Deposit'],
    [TENANT.autopay, 'Autopay'],
    [TENANT.methods, 'Payment methods'],
    [TENANT.pay, 'Payments'],
    [TENANT.messages, 'Messages'],
  ] as const;
  return titles.find(([href]) => isActive(pathname, href))?.[1] ?? null;
}

/** Where a tenant's page goes back to. */
export const tenantBack = (pathname: string): string =>
  [TENANT.autopay, TENANT.methods].some((page) => isActive(pathname, page))
    ? TENANT.pay
    : TENANT.home;

/** True when `pathname` is `href` or a route nested under it. */
export function isActive(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** The page an address belongs to: the closest one, so a template is no lease. */
export function findManagerPage(pathname: string): ManagerPage | undefined {
  return MANAGER_PAGES.filter((page) => isActive(pathname, page.href)).sort(
    (a, b) => b.href.length - a.href.length,
  )[0];
}

/** The place an address belongs to; the account's own pages belong to none. */
export function placeOf(pathname: string, places: readonly Place[] = PLACES): Place | undefined {
  const page = findManagerPage(pathname);
  return (
    places.find(({ href }) => isActive(pathname, href)) ??
    places.find(({ key }) => key === page?.place)
  );
}

/** What a place or the account offers somebody, itself included. */
export function pagesIn(key: Place['key'] | 'account', who: Member): ManagerPage[] {
  const places = placesOf(who);
  return MANAGER_PAGES.filter(
    ({ href, place, hidden }) =>
      !hidden && mayOpen(who, href) && (placeOf(href, places)?.key ?? place) === key,
  );
}

/** Links somebody can follow. */
export const forWhom = <Link extends { href: string }>(who: Member, links: readonly Link[]) =>
  links.filter(({ href }) => leads(who, href));
