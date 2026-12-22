import type { MaintenanceStatus } from '@prisma/client';
import { knownField, type FieldGroup } from '@/lib/lease-create/fields';
import type { TemplateSection } from '@/lib/lease-create/templates';
import type { IconName } from '../shell/nav';

/** The bright set. Every hue has a solid, a tint and an ink that reads on white and on its tint. */
export const HUES = ['blue', 'coral', 'mint', 'grape', 'sun', 'pink', 'aqua'] as const;
export type Hue = (typeof HUES)[number];

/** A stable number for a seed, spread well even for short seeds such as initials. */
export function hashOf(seed: string): number {
  let hash = 0;
  for (const letter of seed.trim().toLowerCase()) hash = (hash * 31 + letter.charCodeAt(0)) >>> 0;
  hash = (hash ^ (hash >>> 13)) >>> 0;
  return hash + (hash >>> 3);
}

/** The same thing always gets the same hue, so people and homes are recognised by it. */
export const hueOf = (seed: string): Hue => HUES[hashOf(seed) % HUES.length];

/** Each part of the app has its own hue, from its place in the menu to the top of its page. */
const AREA_HUES: Record<IconName, Hue> = {
  home: 'blue',
  dashboard: 'blue',
  properties: 'coral',
  tenants: 'pink',
  applications: 'grape',
  leases: 'blue',
  payments: 'mint',
  returns: 'mint',
  maintenance: 'sun',
  documents: 'aqua',
  'roi-analysis': 'grape',
  'rent-analysis': 'coral',
  'rent-comps': 'aqua',
  integrations: 'pink',
  bell: 'sun',
  menu: 'blue',
};

export const areaHue = (area: IconName = 'home'): Hue => AREA_HUES[area];

/** In a lease, a field is coloured by what it is about: people pink, dates grape, money mint. */
export const GROUP_HUES: Record<FieldGroup, Hue> = {
  Parties: 'pink',
  Term: 'grape',
  'Rent & fees': 'mint',
  Home: 'aqua',
  'Local rules': 'coral',
  'House rules': 'blue',
};

/** A field a manager made has no group, so it takes the app's own blue. */
export const fieldHue = (key: string): Hue => {
  const group = knownField(key)?.group;
  return group ? GROUP_HUES[group] : 'blue';
};

export const SECTION_HUES: Record<TemplateSection, Hue> = {
  CLAUSE: 'blue',
  RULE: 'grape',
  DISCLOSURE: 'coral',
};

/** A repair has one colour for where it is, on the manager's board and on the tenant's card. */
export const REPAIR_HUES: Partial<Record<MaintenanceStatus, Hue>> = {
  NEW: 'blue',
  ASSIGNED: 'grape',
  IN_PROGRESS: 'sun',
  DONE: 'mint',
};

export type HomeLook = { wall: string; shade: string; roof: string; door: string; sky: string };

/** What each hue looks like as a house: wall, shaded wall, roof, door and the sky behind it. */
export const HOME_LOOKS: Record<Hue, HomeLook> = {
  blue: { wall: '#5b8cff', shade: '#3b6df0', roof: '#133481', door: '#ffc64d', sky: '#d6e5ff' },
  coral: { wall: '#ff8a6b', shade: '#f4684a', roof: '#a4311a', door: '#133481', sky: '#ffe1d8' },
  mint: { wall: '#3fcf9f', shade: '#1cb382', roof: '#0b5e47', door: '#ff8a6b', sky: '#d3f5e7' },
  grape: { wall: '#a384f5', shade: '#8560e8', roof: '#46299b', door: '#ffc64d', sky: '#e7dfff' },
  sun: { wall: '#ffc64d', shade: '#f7ae1e', roof: '#a4531a', door: '#245bea', sky: '#ffefc9' },
  pink: { wall: '#ff86b7', shade: '#f0629d', roof: '#8f1f57', door: '#133481', sky: '#ffdfec' },
  aqua: { wall: '#4cc6e4', shade: '#22a9cc', roof: '#0b566d', door: '#ff8a6b', sky: '#d4f2fa' },
};
