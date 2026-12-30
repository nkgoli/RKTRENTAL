'use client';

import { usePathname } from 'next/navigation';
import { may } from '@/lib/auth/areas';
import { faceOf, nameOf, statusOf } from '@/lib/homes/look';
import type { Building, Homes, Person, Site } from '@/lib/homes/types';
import { WHOLE } from '@/lib/maintenance/where';
import look from '../look/look.module.css';
import { Door, MoreMenu, Panel } from '../look/Panel';
import { LatestNotes } from '../notes/Notes';
import { useMember } from '../shell/member';
import type { HomeForm } from './HomePanel';
import { RepairForm } from './RepairForm';
import { NextRepair, Repairs } from './Repairs';
import { NewEntry, ThisYear } from './ThisYear';

/** Everybody who lives in a building, by name. */
const residents = (site: Site | Building): Person[] =>
  'homes' in site
    ? [
        ...new Map(
          site.homes.flatMap(({ people }) => people.map((one) => [one.id, one] as const)),
        ).values(),
      ].sort((a, b) => a.name.localeCompare(b.name))
    : [];

/** What is broken in a building and in none of its homes, beside the page it was opened from. */
export function BuildingPanel({
  site,
  homes,
  vendors,
  form,
  setForm,
  reload,
  close,
}: {
  site: Site | Building;
  homes: Homes;
  vendors: string[];
  form: HomeForm | null;
  setForm: (form: HomeForm | null) => void;
  /** Loads the homes again after something was saved. */
  reload: () => Promise<void>;
  close: () => void;
}) {
  const { id, name, repairs, notes, noteCount } = site;
  const money = may(useMember(), 'MONEY');
  const place = { propertyId: id, unitId: null };
  const here = `${usePathname()}?home=${id}`;
  const start = (more?: Pick<HomeForm, 'repair' | 'stage'>) =>
    setForm({ kind: 'repair', home: id, ...more });
  const writing = form?.kind === 'repair' && form;
  const done = async () => {
    setForm(null);
    await reload();
  };
  const cancel = () => setForm(null);
  return (
    <Panel label={nameOf(site)} step={form ? `${form.kind}${form.repair ?? ''}` : ''} close={close}>
      <Door
        title={name}
        word
        mark={faceOf(site, 'repairs', homes.today).mark}
        under={WHOLE}
        status={statusOf(site, 'repairs', homes)}
        close={close}
      />
      {writing ? (
        <RepairForm
          key={writing.repair}
          at={{ propertyId: id }}
          people={residents(site)}
          repair={repairs.find((one) => one.id === writing.repair)}
          stage={writing.stage}
          vendors={vendors}
          back={here}
          done={done}
          cancel={cancel}
        />
      ) : form?.kind === 'cost' || form?.kind === 'income' ? (
        <NewEntry
          kind={form.kind}
          place={place}
          homes={homes}
          reload={reload}
          done={done}
          cancel={cancel}
        />
      ) : (
        <div className={look.acts}>
          <NextRepair repairs={repairs} start={start} />
          <MoreMenu label={`More about ${name}`}>
            <li>
              <a href={`/properties/${id}`}>Details</a>
            </li>
            <li>
              <a href={`/properties/${id}/maintenance`}>All repairs</a>
            </li>
            <li>
              <a href={`/properties/${id}/media`}>Photos</a>
            </li>
          </MoreMenu>
        </div>
      )}
      <Repairs repairs={repairs} start={start} />
      {money && site.otherIncomeCents > 0 && (
        <ThisYear
          kind="income"
          place={place}
          cents={site.otherIncomeCents}
          add={() => setForm({ kind: 'income', home: id })}
        />
      )}
      {money && (
        <ThisYear
          kind="cost"
          place={place}
          cents={site.spentCents}
          add={() => setForm({ kind: 'cost', home: id })}
        />
      )}
      {site.whole && (
        <LatestNotes
          about={{ propertyId: id }}
          notes={notes}
          noteCount={noteCount}
          all={`/properties/${id}#notes`}
          changed={reload}
        />
      )}
    </Panel>
  );
}
