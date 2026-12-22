import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { HomeArt, homeKind } from '@/components/art/HomeArt';
import { Adrift, Launch } from '@/components/art/Launch';
import { Icon } from '@/components/shell/Icons';
import { getApplicantInvitation } from '@/lib/applications/invitations';
import { ApplicantForm } from '@/components/applications/InvitationForms';
import styles from '@/components/applications/invitations.module.css';
import { unitName } from '@/lib/properties/format';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Your rental application | RocketRental',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export default async function ApplyPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const row = await getApplicantInvitation(token);
  if (!row)
    return (
      <Frame art={<Adrift />} title="This invitation is unavailable" centered>
        <p>Ask the property manager for a new link.</p>
      </Frame>
    );
  const { property } = row.unit;
  const unit = row.unit.isImplicit ? 'Whole property' : unitName(row.unit.number);
  if (row.submittedAt)
    return (
      <Frame art={<Launch off />} title="Application received" centered>
        <p>
          The property manager has your application for {property.name} · {unit}.
        </p>
        <p className={styles.muted}>
          This submission does not authorize screening or guarantee approval.
        </p>
      </Frame>
    );
  return (
    <Frame
      art={<HomeArt seed={property.id} kind={homeKind(property._count.units)} />}
      title="Rental application"
    >
      <h2>{property.name}</h2>
      <p>
        {unit} · {property.street}, {property.city}
      </p>
      <p className={styles.muted}>
        Link expires{' '}
        {row.expiresAt.toLocaleDateString('en-US', {
          timeZone: 'UTC',
          month: 'long',
          day: 'numeric',
          year: 'numeric',
        })}
      </p>
      <ApplicantForm
        token={token}
        name={row.draftName ?? row.applicantName}
        email={row.applicantEmail}
        saved={Boolean(row.draftSavedAt)}
      />
    </Frame>
  );
}

function Frame({
  art,
  title,
  centered,
  children,
}: {
  art: ReactNode;
  title: string;
  centered?: boolean;
  children: ReactNode;
}) {
  return (
    <main className={styles.public}>
      <div className={`brand ${styles.brand}`}>
        <Icon name="brand" />
        RocketRental
      </div>
      <section className={styles.publicCard} data-centered={centered || undefined}>
        {art}
        <div>
          <h1 className={styles.title}>{title}</h1>
          {children}
        </div>
      </section>
    </main>
  );
}
