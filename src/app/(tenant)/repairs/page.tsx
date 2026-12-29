import { EmptyState } from '@/components/RouteStates';
import { Fold } from '@/components/look/Fold';
import look from '@/components/look/look.module.css';
import { TENANT } from '@/components/shell/nav';
import { cx } from '@/components/ui/cx';
import { Dots } from '@/components/ui/Dots';
import { Alert } from '@/components/ui/Feedback';
import { requireTenantRole } from '@/lib/auth/access';
import { firstName, shortDay } from '@/lib/homes/look';
import { WHOLE } from '@/lib/maintenance/where';
import { own } from '@/lib/own';
import { unitName } from '@/lib/properties/format';
import { dateIn, dayIn, todayIn } from '@/lib/reader-day';
import { nearDay } from '@/lib/tenant-pay';
import { isOpenRepair, repairState, repairStatusLabel } from '@/lib/tenant-portal';
import { Photo } from '../_components/Photo';
import styles from '../tenant.module.css';
import { loadTenantRepairs } from './data';
import { ONLY_WHILE, parseDescription, saysMore } from './format';

export const dynamic = 'force-dynamic';

type SearchParams = Promise<{ notice?: string }>;

const notices: Record<string, { tone: 'success' | 'warning' | 'error'; text: string }> = {
  submitted: { tone: 'success', text: 'Repair reported.' },
  commented: { tone: 'success', text: 'Comment added.' },
  'comment-failed': { tone: 'error', text: 'Write a comment of up to 2000 characters.' },
  'photo-failed': {
    tone: 'warning',
    text: 'Your repair was reported, but a photo could not be uploaded.',
  },
};

type View = NonNullable<Awaited<ReturnType<typeof loadTenantRepairs>>>;

export default async function TenantRepairsPage({ searchParams }: { searchParams: SearchParams }) {
  const session = await requireTenantRole();
  const notice = own(notices, (await searchParams).notice);
  const view = session.tenantId ? await loadTenantRepairs(session) : null;
  if (!view) return <EmptyState title={ONLY_WHILE} action="See your lease" href={TENANT.lease} />;

  const now = new Date();
  const { zone } = session;
  const day = (moment: Date) => nearDay(dateIn(zone, moment), now);

  type Update = View['repairs'][number]['events'][number];
  const writer = ({ actorId, actor }: Update) =>
    actorId === session.subjectId
      ? 'You'
      : actor?.role === 'TENANT'
        ? firstName(actor.name)
        : 'Manager';

  /** Everything that is known about one, under its name. */
  const about = ({ id, title, vendorName, tenantId, ...repair }: View['repairs'][number]) => {
    const { category, where, text } = parseDescription(repair.description);
    const place =
      repair.unitId === view.unitId ? null : repair.unit ? unitName(repair.unit.number) : WHOLE;
    // Only photos this tenant can open: their leases' uploads, or the home's own.
    const photos = repair.photos.flatMap(({ id: photo, document }) =>
      document && (!document.leaseId || view.leaseIds.includes(document.leaseId))
        ? [{ photo, document }]
        : [],
    );
    return (
      <>
        <p className={cx(styles.said, look.mute)}>
          <Dots items={[place, category, where, `Reported ${day(repair.createdAt)}`, vendorName]} />
        </p>
        {saysMore(text, title) && <p className={styles.said}>{text}</p>}
        {photos.length > 0 && (
          <ul className={styles.photos} aria-label="Photos">
            {photos.map(({ photo, document }, index) => (
              <li key={photo}>
                <Photo
                  alt={`${title}, photo ${index + 1}`}
                  src={
                    document.leaseId
                      ? `/api/files/${document.id}/preview`
                      : `/lease/photos/${document.id}`
                  }
                />
              </li>
            ))}
          </ul>
        )}
        {repair.events.length > 0 && (
          <ul className={styles.rows} aria-label="Updates">
            {repair.events.map((event) => (
              <li key={event.id} className={look.line}>
                {event.kind === 'COMMENT' ? (
                  <span>
                    <b>{writer(event)}:</b> {event.body}
                  </span>
                ) : (
                  <span>{event.toStatus && repairStatusLabel(event.toStatus)}</span>
                )}
                <span className={look.mute}>
                  {shortDay(dayIn(zone, event.createdAt), todayIn(zone, now))}
                  {event.editedAt && ' · Edited'}
                </span>
              </li>
            ))}
          </ul>
        )}
        {tenantId === session.tenantId && (
          <form className={cx('field', styles.reply)} method="post" action="/repairs/comment">
            <input type="hidden" name="requestId" value={id} />
            <input
              name="comment"
              required
              maxLength={2000}
              aria-label={`Add a comment to ${title}`}
              placeholder="Add a comment"
            />
            <button className="btn btn-secondary" type="submit">
              Send
            </button>
          </form>
        )}
      </>
    );
  };

  const open = view.repairs.filter(({ status }) => isOpenRepair(status));
  const over = view.repairs.filter(({ status }) => !isOpenRepair(status));
  return (
    <>
      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}
      <section className={look.sec} id="new-request">
        {view.canReport ? (
          <a className={cx('btn btn-primary', styles.wide)} href={TENANT.report}>
            Report a repair
          </a>
        ) : (
          <p>
            {ONLY_WHILE}. <a href={TENANT.lease}>See your lease</a>
          </p>
        )}
        {!open.length && <p className={cx(styles.said, look.mute)}>None open</p>}
      </section>
      {open.map((repair) => (
        <article key={repair.id} className={look.sec} id={`request-${repair.id}`}>
          <div className={look.head}>
            <h2>{repair.title}</h2>
            <span className={cx(look.mute, look.num)}>{repairState(repair)}</span>
          </div>
          {about(repair)}
        </article>
      ))}
      {over.length > 0 && (
        <section aria-labelledby="done">
          <div className={look.sec}>
            <h2 id="done">Done</h2>
          </div>
          {over.map((repair) => (
            <Fold
              key={repair.id}
              id={`request-${repair.id}`}
              name={repair.title}
              says={
                repair.status === 'DONE' && repair.completedAt
                  ? day(repair.completedAt)
                  : repairStatusLabel(repair.status)
              }
            >
              {about(repair)}
            </Fold>
          ))}
        </section>
      )}
    </>
  );
}
