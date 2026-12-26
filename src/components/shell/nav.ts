import type { IconName } from './Icons';

export type ManagerAction = {
  label: string;
  href: string;
  primary?: boolean;
  /** Stroked icon before the label; use `plus` for create actions instead of a typed "+". */
  icon?: 'plus' | 'arrow-right' | 'arrow-left' | 'download';
};

/** The four places of the app. Everything else is reached from one of them, or from the account. */
export type PlaceKey = 'today' | 'homes' | 'money' | 'leasing';
export type Place = { key: PlaceKey; label: string; href: string };
export const PLACES: Place[] = [
  { key: 'today', label: 'Today', href: '/dashboard' },
  { key: 'homes', label: 'Homes', href: '/properties' },
  { key: 'money', label: 'Money', href: '/money' },
  { key: 'leasing', label: 'Leasing', href: '/leasing' },
];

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
  { label: 'Today', href: '/dashboard', icon: 'today', place: 'today', words: 'home dashboard' },
  {
    label: 'Homes',
    href: '/properties',
    icon: 'homes',
    place: 'homes',
    words: 'properties units buildings',
  },
  { label: 'Tenants', href: '/tenants', icon: 'tenants', place: 'homes', words: 'people renters' },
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
  { label: 'Files', href: '/documents', icon: 'file', place: 'homes', words: 'documents photos' },
  { label: 'Money', href: '/money', icon: 'money', place: 'money', words: 'income costs loans' },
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
  { label: 'Leasing', href: '/leasing', icon: 'leasing', place: 'leasing', words: 'vacant renew' },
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
    actions: [{ label: 'New lease', href: '/leases/new', primary: true, icon: 'plus' }],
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
    label: 'Rent analysis',
    href: '/rent-analysis',
    icon: 'tag',
    place: 'leasing',
    words: 'market comps',
  },
  { label: 'Rent comps', href: '/rent-comps', icon: 'tag', place: 'leasing', hidden: true },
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

/** What can be added from anywhere. A payment, a repair or a tenant opens beside the homes. */
export const ADD: { key: string; label: string; href: string; icon: IconName }[] = [
  { key: 'payment', label: 'Payment', href: '/properties?add=payment', icon: 'money' },
  { key: 'repair', label: 'Repair', href: '/properties?add=repair', icon: 'fix' },
  { key: 'cost', label: 'Cost', href: '/money?add=cost', icon: 'file' },
  { key: 'tenant', label: 'Tenant', href: '/properties?add=tenants', icon: 'tenants' },
  { key: 'lease', label: 'Lease', href: '/leases/new', icon: 'leasing' },
  { key: 'home', label: 'Home', href: '/properties/new', icon: 'homes' },
];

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
export const placeOf = (pathname: string): Place | undefined =>
  PLACES.find(({ key }) => key === findManagerPage(pathname)?.place);
