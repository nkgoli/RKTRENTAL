import { may, type Member } from '@/lib/auth/areas';
import type { Home, HomeLease, Homes, Site } from './types';

/** Of a lease that isn't theirs to work with, only who comes and goes. */
const comesAndGoes = ({ id, from, leaves, next }: HomeLease): HomeLease => ({
  id,
  from,
  leaves,
  next: next && !next.same ? { ...next, to: null } : null,
  to: null,
  monthly: null,
  offer: null,
});

/**
 * A home as somebody on the team sees it. Everybody knows who lives there, who comes and goes, what it
 * looks like and what is noted about it. What belongs to an area they don't have is left out, as if
 * there were none.
 */
export function homeFor(who: Member, home: Home): Home {
  const [money, leasing, repairs] = [may(who, 'MONEY'), may(who, 'LEASING'), may(who, 'REPAIRS')];
  return {
    id: home.id,
    no: home.no,
    name: home.name,
    people: home.people,
    starts: home.starts,
    condition: home.condition,
    photos: home.photos,
    notes: home.notes,
    noteCount: home.noteCount,

    rentCents: money || leasing ? home.rentCents : 0,

    // Nobody hears that rent is paid who may not hear that it is late.
    state: money || home.state === 'vacant' ? home.state : 'none',
    openCents: money ? home.openCents : 0,
    lateSince: money ? home.lateSince : null,
    owesCents: money ? home.owesCents : 0,
    reminded: money ? home.reminded : null,
    dueCents: money ? home.dueCents : 0,
    gotCents: money ? home.gotCents : 0,
    year: money ? home.year : [],
    autopay: money ? home.autopay : [],
    spentCents: money ? home.spentCents : 0,
    otherIncomeCents: money ? home.otherIncomeCents : 0,
    deposits: money ? home.deposits : [],

    lease: leasing ? home.lease : home.lease && comesAndGoes(home.lease),
    draft: leasing ? home.draft : null,
    applicants: leasing ? home.applicants : 0,
    applied: leasing ? home.applied : null,
    chosen: leasing ? home.chosen : null,
    leftOver: leasing ? home.leftOver : null,
    listed: leasing ? home.listed : null,
    asked: leasing ? home.asked : null,
    // What a deposit was spent on is in the letter about it.
    files: leasing ? home.files.filter(({ letter }) => money || !letter) : [],

    repairs: repairs ? home.repairs : [],
  };
}

/**
 * Everybody knows the buildings and what is noted about them, but not what is broken in them, or what
 * they cost and bring in.
 */
const siteFor = <One extends Site>(who: Member, site: One): One => ({
  ...site,
  repairs: may(who, 'REPAIRS') ? site.repairs : [],
  spentCents: may(who, 'MONEY') ? site.spentCents : 0,
  otherIncomeCents: may(who, 'MONEY') ? site.otherIncomeCents : 0,
});

export const homesFor = (who: Member, homes: Homes): Homes => ({
  ...homes,
  bare: homes.bare.map((site) => siteFor(who, site)),
  buildings: homes.buildings.map((building) => ({
    ...siteFor(who, building),
    homes: building.homes.map(({ row, column, ...home }) => ({
      ...homeFor(who, home),
      row,
      column,
    })),
  })),
});
