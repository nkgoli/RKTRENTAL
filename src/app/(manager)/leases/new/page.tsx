import { notFound, redirect } from 'next/navigation';
import { LeaseEditor } from '@/components/lease-editor/LeaseEditor';
import { UnitPicker } from '@/components/lease-editor/UnitPicker';
import { requireArea } from '@/lib/auth/access';
import { runsAll } from '@/lib/auth/areas';
import { tenantsWithTakenEmail } from '@/lib/auth/accounts';
import { db } from '@/lib/db/client';
import { tenantProblem } from '@/lib/esign/signers';
import { homeNames } from '@/lib/homes/plan';
import { findOpenDraft, loadLeaseDraft } from '@/lib/lease-create/drafts';
import { newLeaseDraft, renewalDraft } from '@/lib/lease-create/start';
import { getTemplate, listTemplates } from '@/lib/lease-create/template-service';
import { stateCode } from '@/lib/lease-create/us-states';
import { dateInput } from '@/lib/leases/core';
import { monthlySince } from '@/lib/leases/current';
import { leasesDb } from '@/lib/leases/queries';
import { sessionChannel } from '@/lib/mail/channel';
import { propertiesDb } from '@/lib/properties/data';
import { unitLabel } from '@/lib/properties/format';
import { dateIn } from '@/lib/reader-day';

export const dynamic = 'force-dynamic';

type Search = {
  draft?: string;
  renew?: string;
  unit?: string;
  property?: string;
  applicant?: string;
  /** Once for each of them. */
  tenant?: string | string[];
  /** The day they want to move in. */
  from?: string;
  /** Whose wording it starts with. */
  template?: string;
  fresh?: string;
};

const FILE_KINDS = ['LEASE', 'ADDENDUM', 'DISCLOSURE'] as const;

const shortDate = (date: Date, more?: Intl.DateTimeFormatOptions) =>
  date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC', ...more });

/** Units to choose from, each with the newest draft started for it. */
async function pickerUnits(
  organizationId: string,
  units: Awaited<ReturnType<ReturnType<typeof leasesDb>['formOptions']>>['units'],
  names: ReturnType<typeof homeNames>,
  preferred: string | null,
  /** Of whoever reads when a draft was saved. */
  zone?: string,
) {
  const [drafts, active] = await Promise.all([
    db.lease.findMany({
      where: { organizationId, status: 'DRAFT', draft: { isNot: null } },
      select: { id: true, unitId: true, updatedAt: true },
      orderBy: { updatedAt: 'desc' },
    }),
    db.lease.findMany({
      where: { organizationId, status: 'ACTIVE' },
      select: { unitId: true, startDate: true, endDate: true, term: true },
      orderBy: { endDate: 'desc' },
    }),
  ]);
  const now = new Date();
  return units.map((unit) => {
    const current = active.find(({ unitId }) => unitId === unit.id);
    const own = drafts.filter((draft) => draft.unitId === unit.id);
    const draft = own.find(({ id }) => id === preferred) ?? own[0];
    return {
      id: unit.id,
      property: unit.property.name,
      no: names.get(unit.id)!.no,
      status: unit.status,
      lease:
        current &&
        (monthlySince(current, now)
          ? 'Month to month'
          : `Until ${shortDate(current.endDate, { year: 'numeric' })}`),
      draft: draft && { id: draft.id, saved: shortDate(dateIn(zone, draft.updatedAt)) },
    };
  });
}

export default async function NewLeasePage({ searchParams }: { searchParams: Promise<Search> }) {
  const session = await requireArea('LEASING');
  const { organizationId, subjectId } = session;
  const search = await searchParams;
  const asked = [search.tenant ?? []].flat();

  // A link to a draft resumes it. Once it has started it is a lease like any other.
  const saved = search.draft ? await loadLeaseDraft(organizationId, search.draft) : null;
  if (search.draft && !saved) {
    const lease = await db.lease.findFirst({
      where: { id: search.draft, organizationId },
      select: { id: true },
    });
    if (lease) redirect(`/leases/${lease.id}`);
    notFound();
  }

  const renewId = saved ? saved.renewId : (search.renew ?? null);
  const [{ units, tenants }, source, applicant, wording] = await Promise.all([
    leasesDb(organizationId).formOptions(),
    renewId
      ? db.lease.findFirst({
          where: { id: renewId, organizationId },
          select: { unitId: true, status: true, startDate: true, endDate: true, term: true },
        })
      : null,
    search.applicant
      ? db.application.findFirst({ where: { id: search.applicant, organizationId } })
      : null,
    search.template ? getTemplate(organizationId, search.template) : null,
  ]);
  if (!saved && renewId && source?.status !== 'ACTIVE') notFound();

  const unitId = saved?.unitId ?? source?.unitId ?? search.unit ?? applicant?.unitId ?? undefined;
  const unit = units.find((entry) => entry.id === unitId);
  const names = homeNames(units);
  const openDraft =
    !saved && !search.fresh && unit
      ? await findOpenDraft(organizationId, renewId ? { renewId } : { unitId: unit.id })
      : null;
  if (!unit || openDraft) {
    // A state's lease is for the homes there, where there are any.
    const local = (entry: (typeof units)[number]) =>
      stateCode(entry.property.state) === stateCode(wording?.state);
    const near = wording?.state && units.some(local);
    return (
      <UnitPicker
        initialUnit={openDraft ? unit?.id : undefined}
        backHref={
          search.property ? `/properties/${encodeURIComponent(search.property)}/leases` : '/leasing'
        }
        context={{
          applicant: search.applicant,
          tenants: asked,
          from: search.from,
          renew: renewId ?? undefined,
          template: wording ? { id: wording.id, name: wording.name } : undefined,
        }}
        units={await pickerUnits(
          organizationId,
          units.filter(
            (entry) =>
              (!search.property || entry.propertyId === search.property) &&
              (!renewId || entry.id === unitId) &&
              (!near || local(entry) || entry.id === unitId),
          ),
          names,
          openDraft,
          session.zone,
        )}
      />
    );
  }

  // An email address is contact data anyone can edit; only a promoted application makes a tenant.
  const promoted = (application: { status: string; promotedTenantId: string | null }) =>
    application.status === 'APPROVED'
      ? tenants.find((tenant) => tenant.id === application.promotedTenantId)
      : undefined;
  const applicantTenant = applicant ? promoted(applicant) : undefined;
  const chosen = applicantTenant
    ? [applicantTenant]
    : asked.flatMap((id) => tenants.find((entry) => entry.id === id) ?? []);
  const waiting = applicantTenant ? null : applicant;

  const [
    draft,
    { templates },
    taken,
    applications,
    owner,
    owners,
    accounts,
    files,
    noteCount,
    takenEmails,
    { mode },
  ] = await Promise.all([
    saved?.draft ??
      (renewId
        ? renewalDraft(organizationId, renewId)
        : newLeaseDraft(organizationId, {
            unitId: unit.id,
            tenants: chosen,
            from: search.from,
            templateId: wording?.id,
            zone: session.zone,
          })),
    listTemplates(organizationId),
    db.lease.findMany({
      where: { organizationId, unitId: unit.id, status: 'ACTIVE' },
      select: { startDate: true, endDate: true },
    }),
    db.application.findMany({
      where: { organizationId, unitId: unit.id, status: { in: ['APPROVED', 'REVIEW'] } },
      select: {
        id: true,
        applicantName: true,
        applicantEmail: true,
        status: true,
        promotedTenantId: true,
      },
      orderBy: { appliedAt: 'desc' },
    }),
    unit.property.ownerId
      ? db.user.findFirst({
          where: { id: unit.property.ownerId, organizationId },
          select: { name: true, email: true, role: true },
        })
      : null,
    unit.property.ownerId || !runsAll(session) ? [] : propertiesDb(organizationId).listOwners(),
    db.tenant.findMany({
      where: { organizationId, userId: { not: null } },
      select: {
        id: true,
        user: { select: { role: true, organizationId: true, email: true, passwordHash: true } },
      },
    }),
    saved
      ? db.document.findMany({
          where: { organizationId, leaseId: saved.leaseId, kind: { not: 'PHOTO' } },
          orderBy: { createdAt: 'asc' },
          select: {
            ...{ id: true, name: true, sizeBytes: true, kind: true, leftOutAt: true },
            _count: { select: { agreementFiles: true } },
          },
        })
      : [],
    saved ? db.note.count({ where: { organizationId, leaseId: saved.leaseId } }) : 0,
    tenantsWithTakenEmail(organizationId),
    sessionChannel(session),
  ]);
  if (!draft) notFound();

  return (
    <LeaseEditor
      // The same page once its first save gives it an address of its own.
      key={`${unit.id}:${renewId ?? ''}`}
      place={names.get(unit.id)!.name}
      placeLabel={unitLabel(unit.property, unit)}
      property={{ id: unit.propertyId, name: unit.property.name }}
      owner={owner && { ...owner, you: unit.property.ownerId === subjectId }}
      owners={owners}
      tenants={tenants.map(({ id, name, email }) => ({
        id,
        name,
        email,
        problem: tenantProblem(
          { email, user: accounts.find((account) => account.id === id)?.user },
          organizationId,
          { invites: mode !== 'off', taken: takenEmails.has(id) },
        ),
      }))}
      // Those who can be added come first, then those closest to it.
      applicants={applications
        .map((application) => ({
          id: application.id,
          name: application.applicantName,
          email: application.applicantEmail,
          status: application.status === 'APPROVED' ? 'Approved' : 'Ready for review',
          tenantId: promoted(application)?.id,
        }))
        .sort(
          (a, b) =>
            Number(Boolean(b.tenantId)) - Number(Boolean(a.tenantId)) ||
            Number(b.status === 'Approved') - Number(a.status === 'Approved'),
        )}
      // One that was never published has no wording to start with yet.
      templates={templates.filter(({ version }) => version > 0)}
      leaseId={saved?.leaseId ?? null}
      renewId={renewId}
      draft={draft}
      savedAt={saved?.savedAt ?? null}
      sent={saved?.sent ?? false}
      files={files.map((file) => ({
        id: file.id,
        name: file.name,
        sizeBytes: Number(file.sizeBytes),
        kind: FILE_KINDS.find((kind) => kind === file.kind) ?? 'OTHER',
        sent: file._count.agreementFiles > 0,
        leftOut: file.leftOutAt !== null,
      }))}
      noteCount={noteCount}
      sourceEnd={source ? dateInput(source.endDate) : undefined}
      sourceMonthly={Boolean(source && monthlySince(source, new Date()))}
      taken={taken.map(({ startDate, endDate }) => ({
        startDate: dateInput(startDate),
        endDate: dateInput(endDate),
      }))}
      notice={
        waiting
          ? `${waiting.applicantName}${waiting.applicantEmail ? ` (${waiting.applicantEmail})` : ''} isn’t a tenant yet. Approve and promote their application first.`
          : undefined
      }
      noticeApplicantId={waiting?.id}
      today={dateInput(new Date())}
      exitHref={`/leasing?home=${encodeURIComponent(unit.id)}`}
    />
  );
}
