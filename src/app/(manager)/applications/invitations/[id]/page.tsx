import { randomUUID } from 'node:crypto';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireArea } from '@/lib/auth/access';
import {
  getManagerInvitation,
  invitationMessage,
  isArchived,
} from '@/lib/applications/invitations';
import {
  deliveryLabels,
  invitationLink,
  invitationStatus,
  InvitationError,
} from '@/lib/applications/invitation-policy';
import { invitationDeliveryState } from '@/lib/applications/pipeline';
import { applyMode } from '@/lib/listings/apply';
import { PageHeader } from '@/components/shell/PageHeader';
import { Alert, Badge } from '@/components/ui';
import { InvitationDelivery } from '@/components/applications/InvitationForms';
import { InvitationMenu } from '@/components/applications/InvitationMenu';
import { LocalTime } from '@/components/lease-document/LocalTime';
import styles from '@/components/applications/invitations.module.css';
import { formatDate, unitLabel, unitName } from '@/lib/properties/format';
import { dateIn } from '@/lib/reader-day';

export default async function InvitationPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requireArea('LEASING');
  const row = await getManagerInvitation(session, (await params).id).catch((error) => {
    if (error instanceof InvitationError && error.status === 404) notFound();
    throw error;
  });
  const now = new Date();
  const onDay = (moment: Date) => formatDate(dateIn(session.zone, moment));
  const expired = row.expiresAt <= now;
  const archived = isArchived(row.unit);
  const latest = row.attempts.find((a) => a.generation === row.generation);
  const delivery = invitationDeliveryState(row, latest, now);
  let link: string | undefined;
  let preview: { subject: string; body: string } | undefined;
  let configurationError = '';
  if (!expired && !archived && !row.submittedAt)
    try {
      link = invitationLink(row.tokenCipher);
      preview = invitationMessage(row);
    } catch (e) {
      configurationError = e instanceof Error ? e.message : 'Application link unavailable.';
    }
  const mails = (await applyMode(session.organizationId)) !== 'off';
  const scope = { propertyId: row.unit.propertyId, unitId: row.unitId };
  const query = new URLSearchParams(scope);
  const home = `${row.unit.property.name} · ${row.unit.isImplicit ? 'Whole property' : unitName(row.unit.number)}`;
  const name = row.draftName ?? row.applicantName;
  const { application } = row;
  return (
    <section className={styles.page} aria-label="Application invitation">
      <PageHeader
        title={name}
        meta={`${row.applicantEmail} · ${home}`}
        back={{ href: `/applications?${query}`, label: 'Applications' }}
      />
      <div className={styles.grid}>
        <section className={`card ${styles.formCard}`} aria-labelledby="invitation-status-title">
          <div className="card-header">
            <h2 id="invitation-status-title">{invitationStatus(row, now)}</h2>
            <p className={styles.caption}>
              {row.submittedAt
                ? `Submitted ${onDay(row.submittedAt)}`
                : archived
                  ? 'Property archived'
                  : `${expired ? 'Link expired' : 'Link expires'} ${onDay(row.expiresAt)}`}
            </p>
          </div>
          <div className={styles.statusLine}>
            <Badge tone={delivery.tone}>{delivery.label}</Badge>
            {!row.submittedAt && (
              <InvitationMenu
                entry={{
                  ...{ id: row.id, name, email: row.applicantEmail },
                  home: { id: row.unitId, name: unitLabel(row.unit.property, row.unit) },
                  begun: Boolean(row.draftSavedAt),
                  works: !expired && !archived,
                }}
                scope={scope}
                className={styles.menu}
              />
            )}
          </div>
          {application && (
            <div className={styles.actions}>
              <Link
                className="btn btn-primary"
                href={`/applications?${new URLSearchParams({
                  propertyId: application.unit.propertyId,
                  ...{ unitId: application.unitId, applicant: application.id },
                })}#selected-applicant`}
              >
                Review application
              </Link>
            </div>
          )}
          {link && !mails && (
            <p className={styles.notice}>Email isn’t set up. Copy the link instead.</p>
          )}
          {configurationError && <Alert tone="error">{configurationError}</Alert>}
          <InvitationDelivery
            id={row.id}
            generation={row.generation}
            requestKey={randomUUID()}
            link={link}
            expired={expired}
            submitted={Boolean(row.submittedAt)}
            archived={archived}
            tried={Boolean(latest)}
            mails={mails}
          />
          {row.attempts.length > 0 && (
            <details>
              <summary>Emails</summary>
              <ul className={styles.history}>
                {row.attempts.map((a) => (
                  <li key={a.id}>
                    {deliveryLabels[a.status] ?? a.status}
                    <br />
                    <LocalTime value={a.createdAt.toISOString()} />
                    {a.generation < row.generation && ' · Old link'}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </section>
        <aside className={`card ${styles.formCard}`} aria-labelledby="invitation-preview-title">
          <div className="card-header">
            <h2 id="invitation-preview-title">Email</h2>
          </div>
          {preview ? (
            <>
              <p className={styles.muted}>To: {row.applicantEmail}</p>
              <strong>{preview.subject}</strong>
              <p className={styles.preview}>{preview.body}</p>
            </>
          ) : (
            !row.submittedAt &&
            !archived && (
              <p className={styles.muted}>
                {configurationError
                  ? 'No preview until secure links are set up.'
                  : 'Renew the link to preview its email.'}
              </p>
            )
          )}
        </aside>
      </div>
    </section>
  );
}
