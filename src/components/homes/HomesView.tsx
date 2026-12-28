'use client';

import type { CSSProperties, MouseEvent } from 'react';
import { loadTodayAction } from '@/app/(manager)/properties/home-actions';
import { runsAll } from '@/lib/auth/areas';
import {
  allHomes,
  allPlaces,
  countsOf,
  faceOf,
  isHome,
  kindsOf,
  lastDayOf,
  lookFrom,
  lookIn,
  looksOf,
  MONTHLY,
  monthName,
  monthYear,
  nameOf,
  rowUnder,
  statusOf,
  sumOf,
  usd,
  type Kind,
  type Look,
} from '@/lib/homes/look';
import type { Building, Home, Homes, Site } from '@/lib/homes/types';
import { WHOLE } from '@/lib/maintenance/where';
import { tasksOf, waitingIn, type Today } from '@/lib/today/tasks';
import { useAddress } from '../look/address';
import look from '../look/look.module.css';
import { useLive } from '../look/live';
import { MoreMenu } from '../look/Panel';
import { Icon } from '../shell/Icons';
import { useMember } from '../shell/member';
import { pagesIn } from '../shell/nav';
import { useWaiting } from '../shell/waiting';
import { cx } from '../ui/cx';
import { useBeside } from './beside';
import styles from './homes.module.css';
import { ARCHIVED } from './NoHomes';

const ADDRESS = ['look', 'only', 'view', 'home', 'form', 'add'] as const;
const LOOK_NAMES: Record<Look, string> = { rent: 'Rent', leases: 'Leases', repairs: 'Repairs' };
const PUT_AWAY = { label: ARCHIVED.action, href: ARCHIVED.href };
/** With more homes than this, a list is easier to read than the buildings. */
const MANY = 200;
const NO_HOMES = 'No homes';

/** Every home, by building or in a list, and beside it the one that is open. */
export function HomesView({
  today: given,
  vendors,
  email,
  archived,
}: {
  today: Today;
  /** Names of those who do repairs. */
  vendors: string[];
  /** Emails can be sent. */
  email: boolean;
  /** How many buildings and units were put away. */
  archived: number;
}) {
  const [today, reload] = useLive(given, loadTodayAction);
  const { homes } = today;
  useWaiting(waitingIn(tasksOf(today).now));
  const address = useAddress(ADDRESS);
  const { values, show } = address;
  const who = useMember();
  const looks = looksOf(who);
  const seen = lookFrom(who, values.look);
  /** The same as whole lists. */
  const lists = [
    ...pagesIn('homes', who).filter(({ href }) => href !== '/properties'),
    ...(archived ? [PUT_AWAY] : []),
  ];
  const counts = countsOf(homes, seen);
  const only = counts.find(({ kind }) => kind === values.only)?.kind;
  const all = allHomes(homes);
  const many = all.length > MANY;
  const list = values.view === 'list' || (many && values.view !== 'map');
  const { follow, beside } = useBeside({
    names: ADDRESS,
    address,
    homes,
    seen,
    vendors,
    email,
    reload,
  });
  // What is broken in none of the homes stands with them.
  const places =
    seen === 'repairs'
      ? allPlaces(homes).filter((one) => isHome(one) || one.repairs.length > 0)
      : all;
  const shown = (one: Home | Site) => !only || kindsOf(one, seen, homes.today).includes(only);
  const more = lists.length > 0 && (
    <MoreMenu>
      {lists.map(({ label, href }) => (
        <li key={href}>
          <a href={href}>{label}</a>
        </li>
      ))}
    </MoreMenu>
  );

  const shows: Shows = { seen, only, homes, open: values.home, follow };

  return (
    <div className={look.body}>
      <div className={look.main}>
        <div className={look.top}>
          <h1>Homes</h1>
          {looks.length > 1 ? (
            <div className={look.side}>
              <div className={look.seg} role="group" aria-label="Show">
                {looks.map((name) => (
                  <button
                    key={name}
                    type="button"
                    aria-pressed={name === seen}
                    onClick={() => show({ look: lookIn(who, name), only: '' })}
                  >
                    {LOOK_NAMES[name]}
                  </button>
                ))}
              </div>
              {more}
            </div>
          ) : (
            more
          )}
        </div>
        <div className={look.tools}>
          <div className={cx(look.chips, styles.counts)} role="group" aria-label="Filter">
            {counts.map(({ kind, mark, label, brief, count }) => (
              <button
                key={kind}
                type="button"
                className={look.chip}
                aria-pressed={kind === only}
                onClick={() => show({ only: kind === only ? '' : kind })}
              >
                <span className={look.dot} data-mark={mark} />
                <b>{count}</b>
                <span className={styles.far}>{label}</span>
                <span className={styles.near}>{brief}</span>
              </button>
            ))}
          </div>
          <div
            className={cx(look.seg, look.icons, styles.views, (many || list) && styles.many)}
            role="group"
            aria-label="View"
          >
            <button
              type="button"
              aria-label="Buildings"
              aria-pressed={!list}
              onClick={() => show({ view: many ? 'map' : '' })}
            >
              <Icon name="map" size={20} />
            </button>
            <button
              type="button"
              aria-label="List"
              aria-pressed={list}
              onClick={() => show({ view: many ? '' : 'list' })}
            >
              <Icon name="list" size={20} />
            </button>
          </div>
        </div>
        {list ? (
          <HomeList
            places={places.filter(shown)}
            bare={only ? [] : homes.bare}
            seen={seen}
            homes={homes}
            open={values.home}
            follow={follow}
          />
        ) : (
          <div className={styles.street}>
            {homes.buildings.map((one) => (
              <Block key={one.id} building={one} {...shows} />
            ))}
            {homes.bare.map((one) => (
              <Bare key={one.id} building={one} adds={runsAll(who)} {...shows} />
            ))}
          </div>
        )}
      </div>
      {beside}
    </div>
  );
}

type Follow = (id: string) => (event: MouseEvent) => void;
/** What the tiles say, and which of them is open. */
type Shows = { seen: Look; only?: Kind; homes: Homes; open: string; follow: Follow };

/** A home, or a building on its own. */
function Tile({ one, seen, only, homes, open, follow }: Shows & { one: Home | Site }) {
  const { today } = homes;
  const face = faceOf(one, seen, today);
  const off = only && !kindsOf(one, seen, today).includes(only);
  const people = isHome(one) ? one.people.slice(0, 1) : [];
  return (
    <a
      data-home={one.id}
      className={cx(styles.tile, off && styles.off)}
      data-mark={face.mark}
      aria-current={one.id === open ? 'true' : undefined}
      aria-label={[nameOf(one), ...people.map(({ name }) => name), statusOf(one, seen, homes)].join(
        ', ',
      )}
      href={`/properties?home=${one.id}`}
      onClick={follow(one.id)}
    >
      <span className={styles.no}>
        {isHome(one) ? one.no || <Icon name="home" size={20} /> : WHOLE}
      </span>
      <span className={styles.value}>
        {face.value}
        {face.icon && (
          <Icon
            name={face.icon}
            size={face.icon === 'fix' ? 15 : 16}
            weight={face.icon === 'check' ? 2.4 : 2.1}
          />
        )}
      </span>
      <span className={styles.who}>{face.who}</span>
    </a>
  );
}

/** Under its homes: what is broken in none of them. */
function Own({ building, row, ...shows }: Shows & { building: Site; row: number }) {
  if (shows.seen !== 'repairs' || !building.repairs.length) return null;
  return (
    <li className={styles.own} style={{ gridRow: row }}>
      <Tile one={building} {...shows} />
    </li>
  );
}

function Block({ building, ...shows }: Shows & { building: Building }) {
  const { seen, homes } = shows;
  const across = building.columns;
  const house = building.homes.length === 1 && !building.homes[0].no;
  return (
    <section
      className={cx(
        house ? styles.house : styles.block,
        across > 4 && styles.many,
        seen === 'leases' && styles.leases,
      )}
      aria-labelledby={`building-${building.id}`}
      style={{ '--across': across } as CSSProperties}
    >
      <ul className={styles.floors}>
        {building.homes.map((home) => (
          <li key={home.id} style={{ gridRow: home.row, gridColumn: home.column }}>
            <Tile one={home} {...shows} />
          </li>
        ))}
        <Own building={building} row={rowUnder(building)} {...shows} />
      </ul>
      <div className={styles.ground}>
        <h2 id={`building-${building.id}`}>
          <a href={`/properties/${building.id}`}>{building.name}</a>
        </h2>
        {!house && <span className={look.mute}>{sumOf(building, seen, homes.today)}</span>}
      </div>
    </section>
  );
}

/** A building that has no home yet, or none any more. */
function Bare({ building, adds, ...shows }: Shows & { building: Site; adds: boolean }) {
  const { id, name } = building;
  const tile = cx(styles.tile, styles.bare);
  return (
    <section className={styles.house} aria-labelledby={`building-${id}`}>
      <ul className={styles.floors} style={{ '--across': 1 } as CSSProperties}>
        <li>
          {adds ? (
            <a
              className={tile}
              href={`/properties/${id}#add-unit`}
              aria-label={`Add unit to ${name}`}
            >
              <Icon name="plus" size={18} />
              Add unit
            </a>
          ) : (
            <p className={tile}>{NO_HOMES}</p>
          )}
        </li>
        <Own building={building} row={2} {...shows} />
      </ul>
      <div className={styles.ground}>
        <h2 id={`building-${id}`}>
          <a href={`/properties/${id}`}>{name}</a>
        </h2>
      </div>
    </section>
  );
}

function HomeList({
  places,
  bare,
  seen,
  homes,
  open,
  follow,
}: Omit<Shows, 'only'> & {
  places: (Home | Site)[];
  bare: Site[];
}) {
  const { month, today } = homes;
  const looks = looksOf(useMember());
  const [money, leases] = [looks.includes('rent'), looks.includes('leases')];
  const mending = seen === 'repairs';
  const repairs = mending || (!money && looks.includes('repairs'));
  return (
    <table className={styles.list}>
      <thead>
        <tr>
          <th scope="col">Home</th>
          <th scope="col">Tenant</th>
          {(money || leases) && (
            <th scope="col" className={look.num}>
              Rent
            </th>
          )}
          {money && <th scope="col">{monthName(month)}</th>}
          {leases && (
            <th scope="col" className={look.num}>
              Lease ends
            </th>
          )}
          {repairs && <th scope="col">Repairs</th>}
        </tr>
      </thead>
      <tbody>
        {places.map((one) => {
          const home = isHome(one) ? one : null;
          const last = home && lastDayOf(home);
          return (
            <tr key={one.id} data-on={one.id === open || undefined}>
              <th scope="row">
                <a
                  data-home={one.id}
                  aria-current={one.id === open ? 'true' : undefined}
                  href={`/properties?home=${one.id}`}
                  onClick={follow(one.id)}
                >
                  {nameOf(one)}
                </a>
              </th>
              <td>{home?.people.map(({ name }) => name).join(', ')}</td>
              {(money || leases) && (
                <td className={cx(look.num, styles.far)}>{home && usd(home.rentCents)}</td>
              )}
              {money && (
                <td className={cx(mending && styles.far)}>
                  {home && (
                    <span className={styles.stands}>
                      <span className={look.dot} data-mark={faceOf(home, 'rent', today).mark} />
                      {standsAs(home)}
                    </span>
                  )}
                </td>
              )}
              {leases && (
                <td className={cx(look.num, (money || mending) && styles.far)}>
                  {home?.lease ? (last ? monthYear(last) : MONTHLY) : ''}
                </td>
              )}
              {repairs && (
                <td className={cx(leases && !mending && styles.far)}>
                  {one.repairs.length > 0 && (
                    <span className={styles.stands}>
                      <span className={look.dot} data-mark={faceOf(one, 'repairs', today).mark} />
                      {statusOf(one, 'repairs', homes)}
                    </span>
                  )}
                </td>
              )}
            </tr>
          );
        })}
        {bare.map(({ id, name }) => (
          <tr key={id}>
            <th scope="row">
              <a href={`/properties/${id}`}>{name}</a>
            </th>
            <td colSpan={1 + [money || leases, money, leases, repairs].filter(Boolean).length}>
              {NO_HOMES}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** A home's rent in a word or two. */
const standsAs = ({ state, openCents }: Home) =>
  ({
    paid: 'Paid',
    way: 'On its way',
    late: `${usd(openCents)} late`,
    due: `${usd(openCents)} due`,
    none: 'Nothing due',
    vacant: 'Vacant',
  })[state];
