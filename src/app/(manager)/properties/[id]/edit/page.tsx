import { notFound } from 'next/navigation';
import { PageHeader } from '@/components/shell/PageHeader';
import { requireManagerRole } from '@/lib/auth/access';
import { db } from '@/lib/db/client';
import { analysisService } from '@/lib/analysis/service';
import { roiReturnPath } from '@/lib/analysis/return-path';
import { propertiesDb } from '@/lib/properties/data';
import { PropertyForm, type RoiEditContext } from '../../_components/PropertyForm';
import { loadProperty } from '../property';
import styles from '../../properties.module.css';

export default async function EditPropertyPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [session, { id }, query = {}] = await Promise.all([
    requireManagerRole(),
    params,
    searchParams,
  ]);
  const [property, owners] = await Promise.all([
    loadProperty(session.organizationId, id),
    propertiesDb(session.organizationId).listOwners(),
  ]);
  if (!property) notFound();
  const returnTo = roiReturnPath(query.returnTo, id);
  // Opened from Returns & ROI: prefill the baseline the analysis actually uses.
  let roi: RoiEditContext | undefined;
  if (returnTo) {
    const analysis = analysisService(session, db);
    const [saved, draft] = await Promise.all([analysis.loadSaved(id), analysis.loadDraft(id)]);
    const payload = (saved.ok && saved.data?.payload) || (draft.ok ? draft.data.payload : null);
    if (payload)
      roi = {
        returnTo,
        payload,
        field: typeof query.field === 'string' ? query.field : undefined,
        saved:
          saved.ok && saved.data
            ? `${saved.data.status.toLowerCase()} revision ${saved.data.revision}`
            : null,
      };
  }
  const cancelHref = roi?.returnTo ?? `/properties/${id}`;
  return (
    <>
      <PageHeader
        title={roi ? 'Edit ROI assumptions' : 'Edit property'}
        back={{ href: cancelHref, label: roi ? 'Returns & ROI' : property.name }}
        actions={[]}
      />
      <div className={styles.formPage}>
        <PropertyForm
          key={property.id}
          owners={owners}
          cancelHref={cancelHref}
          roi={roi}
          initial={{
            ...property,
            ownerId: property.owner?.id ?? null,
            unitCount: property.units.filter((unit) => unit.status !== 'ARCHIVED').length,
          }}
        />
      </div>
    </>
  );
}
