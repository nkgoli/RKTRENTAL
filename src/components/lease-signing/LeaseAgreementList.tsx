import { HomeArt, homeKind } from '@/components/art/HomeArt';
import ws from '@/components/lease-document/workspace.module.css';
import { Badge, type BadgeTone } from '@/components/ui/Badge';
import type { PrismaClient } from '@prisma/client';
import type { AuthSession } from '@/lib/auth/session';
import { db } from '@/lib/db/client';
import { agreementText } from '@/lib/leases/core';
import { statusLabel, term, unitLabel } from '@/lib/leases/format';
import { wholeDays } from '@/lib/properties/format';
import { FileLinks } from './FileLinks';
import styles from './signing.module.css';

type Agreement = {
  signedAt: Date | null;
  supersededAt: Date | null;
  parties: { userId: string; signedAt: Date | null }[];
};

type Standing = {
  label: string;
  tone: BadgeTone;
  action: string | null;
  /** Sent, and not signed by everyone yet. */
  open?: boolean;
  /** Waiting for the person looking at it. */
  mine?: boolean;
};

/** Where a lease stands for the person looking at it. */
function standing(
  status: Parameters<typeof statusLabel>[0],
  agreement: Agreement | undefined,
  userId: string,
): Standing | null {
  const signed = agreement && !agreement.supersededAt && agreement.signedAt;
  // Nobody signs a lease that is over, whether it ran or was called off before that.
  if (status === 'ENDED' || status === 'TERMINATED')
    return { label: statusLabel(status), tone: 'neutral', action: signed ? 'View' : null };
  if (!agreement) return null;
  if (agreement.supersededAt)
    return { label: 'Being updated', tone: 'neutral', action: null, open: true };
  if (signed) return { label: 'Signed', tone: 'success', action: 'View' };
  const me = agreement.parties.find((party) => party.userId === userId);
  return me && !me.signedAt
    ? { label: 'Ready to sign', tone: 'warning', action: 'Review and sign', open: true, mine: true }
    : { label: 'Waiting for others', tone: 'info', action: 'View', open: true };
}

/** Every lease a tenant or a property owner is part of, the ones to sign first. */
export async function leaseAgreements(session: AuthSession, client: PrismaClient = db) {
  if (session.role !== 'OWNER' && session.role !== 'TENANT') return [];
  if (session.role === 'TENANT' && !session.tenantId) return [];
  const leases = await client.lease.findMany({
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
    omit: agreementText,
    include: {
      unit: {
        include: {
          property: {
            include: { _count: { select: { units: { where: { status: { not: 'ARCHIVED' } } } } } },
          },
        },
      },
      agreements: {
        orderBy: { version: 'desc' },
        take: 1,
        omit: { snapshot: true },
        include: { parties: true },
      },
      documents: { where: { agreementFiles: { some: {} } }, orderBy: { createdAt: 'desc' } },
    },
    orderBy: { startDate: 'desc' },
  });
  return leases
    .map((lease) => ({
      lease,
      state: standing(lease.status, lease.agreements[0], session.subjectId),
    }))
    .sort((a, b) => Number(Boolean(b.state?.mine)) - Number(Boolean(a.state?.mine)));
}

export function LeaseAgreementList({
  rows,
  tenantPortal = false,
  currentLeaseId,
}: {
  rows: Awaited<ReturnType<typeof leaseAgreements>>;
  tenantPortal?: boolean;
  /** The lease whose documents the tenant portal already shows. */
  currentLeaseId?: string;
}) {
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
            <span>{wholeDays(term(lease.startDate, lease.endDate, lease.term === 'MONTHLY'))}</span>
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
