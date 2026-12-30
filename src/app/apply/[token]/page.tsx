import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { ApplicantForm } from '@/components/applications/ApplicantForm';
import styles from '@/components/applications/apply.module.css';
import { Brand } from '@/components/company/Logo';
import { LocalTime } from '@/components/lease-document/LocalTime';
import look from '@/components/look/look.module.css';
import { Door } from '@/components/look/Panel';
import { Icon } from '@/components/shell/Icons';
import { cx } from '@/components/ui/cx';
import { FROM_LISTING, type ApplicantFacts } from '@/lib/applications/invitation-policy';
import { getApplicantInvitation, invitedHome } from '@/lib/applications/invitations';
import type { Company } from '@/lib/company/core';
import { companyOf } from '@/lib/company/load';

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
      <Page title="This invitation is unavailable">
        <p>Ask the property manager for a new link.</p>
      </Page>
    );
  const { property, number, isImplicit } = row.unit;
  const company = companyOf(row.organization);
  // Whoever found it by its page knows no more than that says.
  const home =
    row.createdBy === FROM_LISTING ? (
      <Door title={invitedHome(row)} word mark="plain" />
    ) : (
      <Door
        title={isImplicit ? property.name : number}
        word={isImplicit || number.length > 6}
        mark="plain"
        under={isImplicit ? property.street !== property.name && property.street : property.name}
        status={isImplicit ? property.city : `${property.street}, ${property.city}`}
      />
    );
  if (row.submittedAt)
    return (
      <Page title="Application received" company={company} home={home}>
        <p>The property manager will be in touch.</p>
      </Page>
    );
  return (
    <Page
      title="Rental application"
      company={company}
      home={home}
      form={
        <ApplicantForm
          token={token}
          name={row.draftName ?? row.applicantName}
          email={row.applicantEmail}
          draft={(row.draft ?? {}) as Partial<ApplicantFacts>}
        />
      }
    >
      <p className={cx(look.mute, look.small)}>
        Open until <LocalTime value={row.expiresAt.toISOString()} dateOnly />
      </p>
    </Page>
  );
}

function Page({
  title,
  company,
  home,
  form,
  children,
}: {
  title: string;
  company?: Company;
  home?: ReactNode;
  form?: ReactNode;
  children: ReactNode;
}) {
  return (
    <main className={styles.page}>
      <div className={styles.brand}>
        <Brand company={company}>
          <Icon name="brand" />
          RocketRental
        </Brand>
      </div>
      <section className={styles.card}>
        {home}
        <div className={styles.about}>
          <h1>{title}</h1>
          {children}
        </div>
        {form}
      </section>
    </main>
  );
}
