export type IconName =
  | 'home'
  | 'bell'
  | 'menu'
  | 'dashboard'
  | 'properties'
  | 'tenants'
  | 'leases'
  | 'applications'
  | 'payments'
  | 'returns'
  | 'roi-analysis'
  | 'rent-analysis'
  | 'rent-comps'
  | 'maintenance'
  | 'documents'
  | 'integrations';

export type ManagerAction = {
  label: string;
  href: string;
  primary?: boolean;
  /** Stroked icon before the label; use `plus` for create actions instead of a typed "+". */
  icon?: 'plus' | 'arrow-right' | 'arrow-left' | 'download';
};

export type ManagerNavItem = {
  label: string;
  href: string;
  icon: IconName;
  /** Topbar heading when it differs from the nav label. */
  title?: string;
  actions?: ManagerAction[];
  /** Route stays reachable and titled, but has no sidebar link. */
  hidden?: boolean;
  /** Other routes that belong to this sidebar entry and mark it current. */
  activeFor?: string[];
};

export type ManagerNavGroup = {
  label: string;
  items: ManagerNavItem[];
  /** Sidebar heading is omitted (the label still feeds the page eyebrow). */
  hideLabel?: boolean;
  /** Rendered at the bottom of the sidebar, below the other groups. */
  pinned?: boolean;
};

export const managerNav: ManagerNavGroup[] = [
  {
    label: 'Portfolio',
    items: [
      {
        label: 'Home',
        href: '/dashboard',
        icon: 'home',
        actions: [
          { label: 'View reports', href: '/returns', icon: 'arrow-right' },
          { label: 'Add property', href: '/properties?add=1', primary: true, icon: 'plus' },
        ],
      },
      {
        label: 'Properties',
        href: '/properties',
        icon: 'properties',
        actions: [
          { label: 'Add property', href: '/properties?add=1', primary: true, icon: 'plus' },
        ],
      },
    ],
  },
  {
    label: 'Leasing',
    items: [
      {
        label: 'People',
        href: '/tenants',
        icon: 'tenants',
        activeFor: ['/owners'],
        // Tenants are created from approved applicants, so the shortcut leads to Applications.
        actions: [
          {
            label: 'Review applications',
            href: '/applications',
            primary: true,
            icon: 'arrow-right',
          },
        ],
      },
      {
        label: 'Owners',
        href: '/owners',
        icon: 'tenants',
        title: 'People',
        actions: [{ label: 'Add owner', href: '/owners?add=1', primary: true, icon: 'plus' }],
        hidden: true,
      },
      {
        label: 'Applications',
        href: '/applications',
        icon: 'applications',
        title: 'Applications & invitations',
      },
      {
        label: 'Leases',
        href: '/leases',
        icon: 'leases',
        actions: [{ label: 'New lease', href: '/leases/new', primary: true, icon: 'plus' }],
      },
    ],
  },
  {
    label: 'Money',
    items: [
      { label: 'Payments', href: '/payments', icon: 'payments' },
      {
        label: 'Portfolio returns',
        href: '/returns',
        icon: 'returns',
        title: 'Portfolio returns',
        actions: [{ label: 'Export report', href: '/returns', icon: 'download' }],
        hidden: true,
      },
    ],
  },
  {
    label: 'Operations',
    items: [
      { label: 'Maintenance', href: '/maintenance', icon: 'maintenance' },
      { label: 'Documents', href: '/documents', icon: 'documents' },
    ],
  },
  {
    label: 'Analysis',
    items: [
      // Returns and ROI are one workspace: property actuals sit beside projections there,
      // and the portfolio report is reached from it rather than as a competing entry.
      {
        label: 'Returns & ROI',
        href: '/roi-analysis',
        icon: 'roi-analysis',
        activeFor: ['/returns'],
      },
      { label: 'Rent analysis', href: '/rent-analysis', icon: 'rent-analysis' },
      { label: 'Rent comps', href: '/rent-comps', icon: 'rent-comps', hidden: true },
    ],
  },
  {
    label: 'Settings',
    hideLabel: true,
    pinned: true,
    items: [
      { label: 'Integrations', href: '/integrations', icon: 'integrations' },
      { label: 'Notifications', href: '/notifications', icon: 'bell', hidden: true },
      { label: 'Sections', href: '/more', icon: 'menu', title: 'All sections', hidden: true },
    ],
  },
];

/** Phone tab bar: four destinations plus Sections, which lists every section. */
export const mobileTabs: { label: string; href: string; icon: IconName }[] = [
  { label: 'Home', href: '/dashboard', icon: 'home' },
  { label: 'Properties', href: '/properties', icon: 'properties' },
  { label: 'People', href: '/tenants', icon: 'tenants' },
  { label: 'Payments', href: '/payments', icon: 'payments' },
  { label: 'Sections', href: '/more', icon: 'menu' },
];

/** The phone tab marked current: a direct match, otherwise Sections for every other section. */
export function activeMobileTab(pathname: string): string {
  const items = managerNav.flatMap((group) => group.items);
  const direct = mobileTabs.find((tab) =>
    items.some((item) => !item.hidden && item.href === tab.href && isItemActive(pathname, item)),
  );
  return direct?.href ?? '/more';
}
export type TenantTab = { label: string; href: string };

export const tenantTabs: TenantTab[] = [
  { label: 'Home', href: '/home' },
  { label: 'Pay', href: '/pay' },
  { label: 'Lease', href: '/lease' },
  { label: 'Repairs', href: '/repairs' },
];

/** True when `pathname` is `href` or a route nested under it. */
export function isActive(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** True when the sidebar entry is current for pathname, including its related routes. */
export function isItemActive(pathname: string, item: ManagerNavItem): boolean {
  return (
    isActive(pathname, item.href) || !!item.activeFor?.some((href) => isActive(pathname, href))
  );
}

export function findManagerItem(
  pathname: string,
): { group: ManagerNavGroup; item: ManagerNavItem } | undefined {
  for (const group of managerNav) {
    for (const item of group.items) {
      if (isActive(pathname, item.href)) return { group, item };
    }
  }
  return undefined;
}

export function findTenantTab(pathname: string): TenantTab | undefined {
  return tenantTabs.find((t) => isActive(pathname, t.href));
}
