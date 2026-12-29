'use client';

import { useCallback, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { may } from '@/lib/auth/areas';
import type { Side } from '@/lib/auth/person';
import {
  amountOf,
  AT_NAME,
  AT_WORD,
  ROOM_LENGTH,
  SIDES,
  type At,
  type Confirmed,
  type Entry,
} from '@/lib/condition/core';
import type { ConditionView } from '@/lib/condition/load';
import { formatDate } from '@/lib/properties/format';
import { LocalTime } from '../lease-document/LocalTime';
import { useAct } from '../look/act';
import { useLive } from '../look/live';
import look from '../look/look.module.css';
import { Viewer, type Viewed } from '../look/Viewer';
import viewer from '../look/viewer.module.css';
import { Words } from '../look/Words';
import { Icon } from '../shell/Icons';
import { useMember } from '../shell/member';
import { ConfirmDialog, useToast } from '../ui';
import { cx } from '../ui/cx';
import { Dots } from '../ui/Dots';
import {
  addRoomAction,
  confirmReportAction,
  loadConditionAction,
  notOnPaperAction,
  startReportAction,
} from './actions';
import styles from './condition.module.css';
import { EditDay, EditNote, MoveEntry, RemoveEntry, SignedOnPaper } from './dialogs';
import { photoSrc, Room, roomId, type Doing } from './Room';
import { useUploads } from './uploads';

type Asking =
  | { what: 'confirm' | 'day' | 'paper' }
  /** `room` is the one it is in. */
  | { what: Doing; entry: Entry; room: string }
  | null;

/** Whatever had the focus is about to go. The page stays where it is. */
const focusOn = (element: HTMLElement | null) => element?.focus({ preventScroll: true });
const placeOf = (room: string) => document.getElementById(roomId(room));

const SIDE_NAME: Record<Side, string> = { LANDLORD: 'Landlord', TENANT: 'Tenant' };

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
  const who = useMember();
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
  const [act, pending] = useAct(reload);
  const [shown, setShown] = useState<string | null>(null);
  const [naming, setNaming] = useState(false);
  const [asking, setAsking] = useState<Asking>(null);
  const [next, setNext] = useState<{ id: string } | null>(null);
  const [lastRoom, setLastRoom] = useState('');
  const card = useRef<HTMLElement>(null);

  const { report } = view;
  const open = Boolean(report && !report.closed);
  const title = AT_NAME[at];
  const close = () => setAsking(null);
  /** Something was saved in a dialog. */
  const saved = (words: string) => {
    flushSync(close);
    toast.success(words);
    return reload();
  };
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
      {(view.day || (open && side === 'LANDLORD')) && (
        <p className={cx(look.mute, styles.when)}>
          <Dots
            items={[
              view.day && <time dateTime={view.day}>{formatDate(new Date(view.day))}</time>,
              open && side === 'LANDLORD' && (
                <button
                  type="button"
                  aria-label={`${view.day ? 'Edit' : 'Add date'}: ${title}`}
                  onClick={() => setAsking({ what: 'day' })}
                >
                  {view.day ? 'Edit' : 'Add date'}
                </button>
              ),
            ]}
          />
        </p>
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

  const alone = report.rooms.length < 2;
  const picture = (room: { id: string; name: string }, when: At, entry: Entry): Viewed[] =>
    entry.photo
      ? [
          {
            id: entry.photo,
            picture: (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={photoSrc(entry.photo)}
                alt={`${room.name}, ${AT_NAME[when].toLowerCase()}`}
                loading="lazy"
              />
            ),
            about: (
              <>
                {room.name}, {AT_NAME[when].toLowerCase()}
                <small>
                  {entry.by}, <LocalTime value={entry.on} dateOnly />
                </small>
              </>
            ),
            tool: when === at && open && entry.mine && (
              <>
                {!alone && (
                  <button
                    type="button"
                    className={viewer.words}
                    onClick={() => setAsking({ what: 'move', entry, room: room.id })}
                  >
                    Move
                  </button>
                )}
                <button
                  type="button"
                  aria-label="Remove photo"
                  onClick={() => setAsking({ what: 'remove', entry, room: room.id })}
                >
                  <Icon name="trash" size={22} />
                </button>
              </>
            ),
          },
        ]
      : [];
  const photos = report.rooms.flatMap((room) => [
    ...room.before.flatMap((entry) => picture(room, 'MOVE_IN', entry)),
    ...room.entries.flatMap((entry) => picture(room, at, entry)),
  ]);
  const all = report.rooms.flatMap(({ entries }) => entries);
  const mine = report.confirmed[side];
  const theirs = report.confirmed[side === 'LANDLORD' ? 'TENANT' : 'LANDLORD'];
  // A signature on paper can be taken back, and it keeps nobody from adding something.
  const last = Boolean(theirs && !theirs.paper);
  const confirm = () =>
    act(
      () => confirmReportAction(report.id, report.version),
      () => {
        focusOn(card.current);
        toast.success(`${title} confirmed`);
      },
    );
  const undo = () =>
    act(
      () => notOnPaperAction(report.id),
      () => {
        focusOn(card.current);
        toast.success('Signature removed');
      },
    );
  const removed = (room: string) => {
    flushSync(close);
    if (shown === null) focusOn(placeOf(room));
    return reload();
  };
  /** Whoever puts one photo in its place often goes on with the next. */
  const changedPlace = async (entry: Entry, from: string, to: string) => {
    flushSync(close);
    setLastRoom(to);
    if (shown === null) {
      focusOn(placeOf(from));
      toast.success(`Moved to ${report.rooms.find(({ id }) => id === to)!.name}`);
      return reload();
    }
    const beside = report.rooms
      .find(({ id }) => id === from)!
      .entries.flatMap(({ photo }) => photo ?? []);
    const place = beside.indexOf(entry.photo!);
    await reload();
    setNext({ id: beside[place + 1] ?? beside[place - 1] ?? entry.photo! });
  };
  /** What the landlord can do about the tenants' part of it, where they signed on paper. */
  const onPaper = (confirmed: Confirmed) => {
    if (side === 'TENANT' || report.settled) return null;
    if (confirmed?.paper)
      return (
        <button type="button" aria-label="Undo: Signed on paper" disabled={pending} onClick={undo}>
          Undo
        </button>
      );
    if (confirmed || !open || !all.length) return null;
    return (
      <button type="button" disabled={pending} onClick={() => setAsking({ what: 'paper' })}>
        Signed on paper
      </button>
    );
  };

  return (
    <div className={frame}>
      {head}
      <div className={styles.body}>
        <div className={styles.rooms}>
          {report.rooms.map((room, index) => (
            <Room
              key={room.id}
              room={room}
              at={at}
              open={open}
              first={index === 0}
              last={index === report.rooms.length - 1}
              uploads={uploads}
              view={setShown}
              ask={(what, entry) => setAsking({ what, entry, room: room.id })}
              act={act}
              pending={pending}
            />
          ))}
          {open && (
            <div className={styles.room}>
              {naming ? (
                <Words
                  className={styles.words}
                  label="Name"
                  maxLength={ROOM_LENGTH}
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
        <section className={styles.side} aria-label="Confirmation" ref={card} tabIndex={-1}>
          <dl>
            {SIDES.map((one) => {
              const confirmed = report.confirmed[one];
              const paper = one === 'TENANT' && onPaper(confirmed);
              return (
                <div key={one}>
                  <dt>{SIDE_NAME[one]}</dt>
                  <dd className={cx(!confirmed && look.mute)}>
                    {confirmed ? confirmed.by : 'Not confirmed'}
                    {confirmed && (
                      <small>
                        <LocalTime value={confirmed.on} dateOnly />
                        {confirmed.paper && ', on paper'}
                      </small>
                    )}
                    {confirmed?.paper && <small>Recorded by {confirmed.paper.by}</small>}
                    {paper && <small>{paper}</small>}
                  </dd>
                </div>
              );
            })}
          </dl>
          {open && (!mine || mine.paper) && (
            <button
              type="button"
              className={cx('btn', mine ? 'btn-secondary' : 'btn-primary')}
              disabled={pending || uploads.busy || !all.length}
              onClick={() => (last ? setAsking({ what: 'confirm' }) : confirm())}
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
      <Viewer
        photos={photos}
        start={photos.length ? shown : null}
        next={next}
        onClose={() => setShown(null)}
      />
      <ConfirmDialog
        open={asking?.what === 'confirm'}
        onClose={close}
        title={`Confirm the ${title.toLowerCase()} condition?`}
        description="Nobody can change it after that."
        confirmLabel="Confirm"
        tone="primary"
        onConfirm={() => {
          close();
          confirm();
        }}
      >
        <p>
          {amountOf({
            photos: all.filter(({ photo }) => photo).length,
            notes: all.filter(({ text }) => text !== null).length,
          })}
        </p>
      </ConfirmDialog>
      {asking?.what === 'edit' && (
        <EditNote entry={asking.entry} close={close} done={() => saved('Note saved')} />
      )}
      {asking?.what === 'move' && (
        <MoveEntry
          entry={asking.entry}
          rooms={report.rooms.filter(({ id }) => id !== asking.room)}
          last={lastRoom}
          close={close}
          done={(data) => changedPlace(asking.entry, asking.room, String(data.get('room')))}
        />
      )}
      {asking?.what === 'remove' && (
        <RemoveEntry entry={asking.entry} close={close} done={() => removed(asking.room)} />
      )}
      {asking?.what === 'day' && (
        <EditDay
          view={view}
          reportId={report.id}
          close={close}
          done={() => saved(`${title} date saved`)}
        />
      )}
      {asking?.what === 'paper' && (
        <SignedOnPaper
          view={view}
          report={report}
          close={close}
          done={async () => {
            flushSync(close);
            focusOn(card.current);
            toast.success(
              'Signature recorded',
              may(who, 'LEASING')
                ? { label: 'Upload it', href: `/leases/${leaseId}?tab=documents` }
                : undefined,
            );
            await reload();
          }}
        />
      )}
    </div>
  );
}
