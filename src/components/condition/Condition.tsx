'use client';

import { useCallback, useState, useTransition } from 'react';
import {
  amountOf,
  AT_NAME,
  AT_WORD,
  SIDES,
  type At,
  type Entry,
  type Side,
} from '@/lib/condition/core';
import type { ConditionView } from '@/lib/condition/load';
import { formatDate } from '@/lib/properties/format';
import { LocalTime } from '../lease-document/LocalTime';
import { useLive } from '../look/live';
import look from '../look/look.module.css';
import { Viewer, type Viewed } from '../look/Viewer';
import { Icon } from '../shell/Icons';
import { ConfirmDialog, useToast } from '../ui';
import { cx } from '../ui/cx';
import {
  addRoomAction,
  confirmReportAction,
  loadConditionAction,
  removeEntryAction,
  startReportAction,
} from './actions';
import styles from './condition.module.css';
import { photoSrc, Room, Words, type Act } from './Room';
import { useUploads } from './uploads';

const SIDE_NAME: Record<Side, string> = { LANDLORD: 'Landlord', TENANT: 'Tenant' };
const FAILED = 'That didn’t work. Try again.';

/** How a home was as somebody moved in or out, for the landlord and for the tenant. */
export function Condition({
  view: given,
  path,
}: {
  view: ConditionView;
  /** The address of this page, up to which of the two it shows. */
  path: string;
}) {
  const toast = useToast();
  const { leaseId, at, side } = given;
  const [view, reload] = useLive(
    given,
    useCallback(async () => {
      const now = await loadConditionAction(leaseId, AT_WORD[at]);
      if (!now) throw new Error('This report is gone.');
      return now;
    }, [leaseId, at]),
  );
  const uploads = useUploads({ refused: toast.error, done: reload });
  const [pending, begin] = useTransition();
  const [shown, setShown] = useState<string | null>(null);
  const [naming, setNaming] = useState(false);
  const [asking, setAsking] = useState<'confirm' | { remove: string } | null>(null);

  const act: Act = (run, done) =>
    begin(async () => {
      try {
        const answer = await run();
        if ('message' in answer) toast.error(answer.message);
        else done?.();
        // Whatever was refused, somebody else has changed something.
        await reload();
      } catch {
        toast.error(FAILED);
      }
    });

  const { report } = view;
  const open = Boolean(report && !report.closed);
  const title = AT_NAME[at];
  const frame = cx(styles.page, side === 'TENANT' && styles.flat);
  const head = (
    <div className={styles.top}>
      {view.moveOut ? (
        <nav className={look.seg} aria-label="Condition">
          {(Object.keys(AT_NAME) as At[]).map((one) => (
            <a
              key={one}
              href={`${path}at=${AT_WORD[one]}`}
              aria-current={one === at ? 'page' : undefined}
            >
              {AT_NAME[one]}
            </a>
          ))}
        </nav>
      ) : (
        <strong>{title}</strong>
      )}
      {view.day && (
        <time className={look.mute} dateTime={view.day}>
          {formatDate(new Date(view.day))}
        </time>
      )}
    </div>
  );
  if (!report)
    return (
      <div className={frame}>
        {head}
        <div className={styles.none}>
          <h2>No photos yet</h2>
          {view.open && (
            <button
              type="button"
              className="btn btn-primary"
              disabled={pending}
              onClick={() => act(() => startReportAction(leaseId, AT_WORD[at]))}
            >
              Start
            </button>
          )}
        </div>
      </div>
    );

  const picture = (room: string, when: At, entry: Entry): Viewed[] =>
    entry.photo
      ? [
          {
            id: entry.photo,
            picture: (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={photoSrc(entry.photo)}
                alt={`${room}, ${AT_NAME[when].toLowerCase()}`}
                loading="lazy"
              />
            ),
            about: (
              <>
                {room}, {AT_NAME[when].toLowerCase()}
                <small>
                  {entry.by}, <LocalTime value={entry.on} dateOnly />
                </small>
              </>
            ),
            tool: when === at && open && entry.mine && (
              <button
                type="button"
                aria-label="Remove photo"
                onClick={() => setAsking({ remove: entry.id })}
              >
                <Icon name="trash" size={22} />
              </button>
            ),
          },
        ]
      : [];
  const photos = report.rooms.flatMap(({ name, before, entries }) => [
    ...before.flatMap((entry) => picture(name, 'MOVE_IN', entry)),
    ...entries.flatMap((entry) => picture(name, at, entry)),
  ]);
  const all = report.rooms.flatMap(({ entries }) => entries);
  const mine = report.confirmed[side];
  const last = Boolean(report.confirmed[side === 'LANDLORD' ? 'TENANT' : 'LANDLORD']);
  const confirm = () =>
    act(
      () => confirmReportAction(report.id, report.version),
      () => {
        setAsking(null);
        toast.success(`${title} confirmed`);
      },
    );

  return (
    <div className={frame}>
      {head}
      <div className={styles.body}>
        <div className={styles.rooms}>
          {report.rooms.map((room) => (
            <Room
              key={room.id}
              room={room}
              at={at}
              open={open}
              uploads={uploads}
              view={setShown}
              act={act}
              pending={pending}
            />
          ))}
          {open && (
            <div className={styles.room}>
              {naming ? (
                <Words
                  label="Name"
                  pending={pending}
                  save={(name) =>
                    act(
                      () => addRoomAction(report.id, name),
                      () => setNaming(false),
                    )
                  }
                  cancel={() => setNaming(false)}
                />
              ) : (
                <button type="button" className="btn btn-secondary" onClick={() => setNaming(true)}>
                  <Icon name="plus" size={18} />
                  Add room
                </button>
              )}
            </div>
          )}
        </div>
        <section className={styles.side} aria-label="Confirmation">
          <dl>
            {SIDES.map((one) => {
              const confirmed = report.confirmed[one];
              return (
                <div key={one}>
                  <dt>{SIDE_NAME[one]}</dt>
                  <dd className={cx(!confirmed && look.mute)}>
                    {confirmed ? (
                      <>
                        {confirmed.by}
                        <small>
                          <LocalTime value={confirmed.on} dateOnly />
                        </small>
                      </>
                    ) : (
                      'Not confirmed'
                    )}
                  </dd>
                </div>
              );
            })}
          </dl>
          {open && !mine && (
            <button
              type="button"
              className="btn btn-primary"
              disabled={pending || uploads.busy || !all.length}
              onClick={() => (last ? setAsking('confirm') : confirm())}
            >
              Confirm
            </button>
          )}
          {all.length > 0 && (
            <a className="btn btn-secondary" href={`/api/condition/${report.id}`}>
              <Icon name="download" size={18} />
              PDF
            </a>
          )}
        </section>
      </div>
      <Viewer photos={photos} start={photos.length ? shown : null} onClose={() => setShown(null)} />
      <ConfirmDialog
        open={asking === 'confirm'}
        onClose={() => setAsking(null)}
        title={`Confirm the ${title.toLowerCase()} condition?`}
        description="Nobody can change it after that."
        confirmLabel="Confirm"
        tone="primary"
        pending={pending}
        onConfirm={confirm}
      >
        <p>
          {amountOf({
            photos: all.filter(({ photo }) => photo).length,
            notes: all.filter(({ text }) => text !== null).length,
          })}
        </p>
      </ConfirmDialog>
      <ConfirmDialog
        open={asking !== null && asking !== 'confirm'}
        onClose={() => setAsking(null)}
        title="Remove this photo?"
        confirmLabel="Remove"
        pending={pending}
        onConfirm={() => {
          if (asking !== null && asking !== 'confirm')
            act(
              () => removeEntryAction(asking.remove),
              () => setAsking(null),
            );
        }}
      />
    </div>
  );
}
