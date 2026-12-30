/**
 * Who on a landlord's team may do what. Whoever runs the company does everything. A helper has one
 * or more of these areas, and sees nothing of the others. Safe in the browser.
 */
export const AREAS = ['REPAIRS', 'LEASING', 'MONEY'] as const;
export type Area = (typeof AREAS)[number];

/** What each is called, and what somebody can do who has it. */
export const AREA: Record<Area, { name: string; covers: string }> = {
  REPAIRS: { name: 'Repairs', covers: 'Requests and vendors' },
  LEASING: { name: 'Leasing', covers: 'Applicants, tenants, messages, files' },
  MONEY: { name: 'Money', covers: 'Payments, costs, returns, taxes' },
};

/** What somebody was given: all there is, the settings included, or only what is in some areas. */
export type Access = 'ALL' | Area[];
export const accessText = (access: Access): string =>
  access === 'ALL' ? 'Everything' : access.map((area) => AREA[area].name).join(', ');

export type Member = { role: string; areas?: readonly string[] | null };
/** Somebody who looks at the homes of one landlord, and in which time zone. */
export type Viewer = Member & { organizationId: string; zone?: string };

export const areasOf = ({ role, areas }: Member): Area[] =>
  role === 'MANAGER'
    ? [...AREAS]
    : role === 'HELPER'
      ? AREAS.filter((area) => areas?.includes(area))
      : [];

/** Whoever runs the company. The settings, the homes themselves and the team are theirs alone. */
export const runsAll = (who: Member | null | undefined): boolean => who?.role === 'MANAGER';

/** Everybody who works for the landlord. A helper without areas doesn't any more. */
export const onTeam = (who: Member | null | undefined): boolean => !!who && areasOf(who).length > 0;

/** Whether one of these areas is somebody's. */
export const may = (who: Member | null | undefined, ...areas: Area[]): boolean =>
  !!who && areasOf(who).some((area) => areas.includes(area));

export type Opens = 'team' | 'managers' | readonly Area[];

/** Whose a page is, with everything below it. The closest entry counts: a ledger is no lease. */
const PAGES: Record<string, Opens> = {
  '/dashboard': 'team',
  '/find': 'team',
  '/more': 'team',
  '/properties': 'team',
  '/properties/new': 'managers',
  '/properties/archived': 'managers',
  '/properties/*/edit': 'managers',
  '/properties/*/applications': ['LEASING'],
  '/properties/*/documents': ['LEASING'],
  '/properties/*/leases': ['LEASING'],
  '/properties/*/listing': ['LEASING'],
  '/properties/*/maintenance': ['REPAIRS'],
  '/properties/*/payments': ['MONEY'],
  '/properties/*/returns': ['MONEY'],
  '/maintenance': ['REPAIRS'],
  '/leasing': ['LEASING'],
  '/applications': ['LEASING'],
  '/tenants': ['LEASING'],
  '/inbox': ['LEASING'],
  '/documents': ['LEASING'],
  '/rent-analysis': ['LEASING'],
  '/rent-comps': ['LEASING'],
  '/leases': ['LEASING'],
  '/leases/*/condition': 'team',
  '/leases/*/deposit': ['MONEY'],
  '/leases/*/ledger': ['MONEY'],
  '/money': ['MONEY'],
  '/payments': ['MONEY'],
  '/payments/settings': 'managers',
  '/payments/online': 'managers',
  '/returns': ['MONEY'],
  '/roi-analysis': ['MONEY'],
  '/taxes': ['MONEY'],
  '/notifications': ['MONEY'],
  '/notifications/automatic': 'managers',
  '/company': 'managers',
  '/integrations': 'managers',
  '/owners': 'managers',
  '/team': 'managers',
  '/sandbox': 'managers',
};
const ENTRIES = Object.entries(PAGES)
  .map(([page, opens]) => ({ parts: page.split('/'), opens }))
  .sort((a, b) => b.parts.length - a.parts.length);

/** The first part of every address the team has. */
export const TEAM_ROUTES = Object.keys(PAGES).filter((page) => page.lastIndexOf('/') === 0);

/** Whose a page is. Nobody's when it isn't one of the team's. */
export function opensTo(href: string): Opens | null {
  const parts = href.split(/[?#]/)[0].split('/');
  return (
    ENTRIES.find((entry) =>
      entry.parts.every((part, at) => (part === '*' ? parts[at] : part === parts[at])),
    )?.opens ?? null
  );
}

/** Whether a page is there for somebody. Where it isn't, nothing leads to it. */
export function mayOpen(who: Member, href: string): boolean {
  const opens = opensTo(href);
  if (opens === 'team') return onTeam(who);
  if (opens === 'managers') return runsAll(who);
  return opens !== null && may(who, ...opens);
}

/** Whether a link is worth showing to somebody. Only pages of the team can be closed to them. */
export const leads = (who: Member, href: string): boolean =>
  opensTo(href) === null || mayOpen(who, href);
