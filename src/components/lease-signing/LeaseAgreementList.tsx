import { HomeArt, homeKind } from '@/components/art/HomeArt';
import ws from '@/components/lease-document/workspace.module.css';
import { Badge, type BadgeTone } from '@/components/ui/Badge';
import type { AuthSession } from '@/lib/auth/session';
import { db } from '@/lib/db/client';
import { isMonthToMonth } from '@/lib/lease-create/lease-terms';
import { term, unitLabel } from '@/lib/leases/format';
import { FileLinks } from './FileLinks';
import styles from './signing.module.css';

type Agreement = {
  signedAt: Date | null;
  supersededAt: Date | null;
  parties: { userId: string; signedAt: Date | null }[];
};

/** Where a lease stands for the person looking at it. */
function standing(
  agreement: Agreement | undefined,
  userId: string,
): { label: string; tone: BadgeTone; action: string | null; mine?: boolean } | null {
  if (!agreement) return null;
  if (agreement.supersededAt) return { label: 'Being updated', tone: 'neutral', action: null };
  if (agreement.signedAt) return { label: 'Signed', tone: 'success', action: 'View' };
  const me = agreement.parties.find((party) => party.userId === userId);
  return me && !me.signedAt
    ? { label: 'Ready to sign', tone: 'warning', action: 'Review and sign', mine: true }
    : { label: 'Waiting for others', tone: 'info', action: 'View' };
}

/** Every lease a tenant or a property owner is part of, the ones to sign first. Null when none. */
export async function LeaseAgreementList({
  session,
  tenantPortal = false,
  currentLeaseId,
}: {
  session: AuthSession;
  tenantPortal?: boolean;
  /** The lease whose documents the tenant portal already shows. */
  currentLeaseId?: string;
}) {
  if (session.role !== 'OWNER' && session.role !== 'TENANT') return null;
  if (session.role === 'TENANT' && !session.tenantId) return null;
  const leases = await db.lease.findMany({
    where: {
      organizationId: session.organizationId,
      ...(session.role === 'TENANT'
        ? {
            tenants: {
              some: { tenantId: session.tenantId, organizationId: session.organizationId },
            },
          }
        : {
            unit: {
              property: { ownerId: session.subjectId, organizationId: session.organizationId },
            },
          }),
      OR: [{ status: { not: 'DRAFT' } }, { agreements: { some: {} } }],
    },
    include: {
      unit: {
        include: {
          property: {
            include: { _count: { select: { units: { where: { status: { not: 'ARCHIVED' } } } } } },
          },
        },
      },
      draft: { select: { data: true } },
      agreements: { orderBy: { version: 'desc' }, take: 1, include: { parties: true } },
      documents: { where: { agreementFiles: { some: {} } }, orderBy: { createdAt: 'desc' } },
    },
    orderBy: { startDate: 'desc' },
  });
  const rows = leases
    .map((lease) => ({ lease, state: standing(lease.agreements[0], session.subjectId) }))
    // The portal shows its current lease in full below; it is listed only while there is one to sign.
    .filter(({ lease, state }) => state || lease.id !== currentLeaseId)
    .sort((a, b) => Number(Boolean(b.state?.mine)) - Number(Boolean(a.state?.mine)));
  if (!rows.length) return null;
  return (
    <ul className={styles.leases} aria-label="Leases">
      {rows.map(({ lease, state }) => (
        <li key={lease.id}>
          <span className={ws.homeTile} aria-hidden="true">
            <HomeArt
              seed={lease.unit.property.id}
              kind={homeKind(lease.unit.property._count.units)}
            />
          </span>
          <div className={styles.lease}>
            <strong>{unitLabel(lease.unit.property, lease.unit)}</strong>
            <span>{term(lease.startDate, lease.endDate, isMonthToMonth(lease))}</span>
          </div>
          <div className={styles.leaseActions}>
            {state && <Badge tone={state.tone}>{state.label}</Badge>}
            {tenantPortal && lease.id !== currentLeaseId && (
              <a href={`/lease?lease=${lease.id}#documents`}>Documents</a>
            )}
            {state?.action && (
              <a
                className={state.mine ? 'btn btn-primary' : 'btn btn-secondary'}
                href={`/sign/leases/${lease.id}`}
              >
                {state.action}
              </a>
            )}
          </div>
          {!tenantPortal && lease.documents.length > 0 && (
            <ul className={`${styles.files} ${styles.leaseFiles}`}>
              {lease.documents.map((file) => (
                <li key={file.id}>
                  <span>{file.name}</span>
                  <FileLinks id={file.id} name={file.name} mimeType={file.mimeType} />
                </li>
              ))}
            </ul>
          )}
        </li>
      ))}
    </ul>
  );
}
