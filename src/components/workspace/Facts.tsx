'use client';

import { useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { SaveDialog } from '@/app/(manager)/leases/SaveDialog';
import { saveFactsAction } from '@/app/(manager)/properties/home-actions';
import { BALCONY, FactFields, nounOf } from '@/components/homes/Facts';
import { useEntry } from '@/components/look/useEntry';
import { Action, Badge, Card, CardHeader, useToast } from '@/components/ui';
import { formatMoney } from '@/lib/properties/format';
import type { FieldErrors, UnitInput } from '@/lib/properties/validation';
import styles from './WorkspaceOverview.module.css';

/** What a home is like. Its status is in the header of the page. */
export function FactsCard({
  unitId,
  facts,
  rents = true,
  edits = true,
}: {
  unitId: string;
  facts: UnitInput;
  /** What it is let for is somebody's to know. */
  rents?: boolean;
  /** They change it here. */
  edits?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const noun = nounOf(facts);
  // Somebody can have written the balcony down as well.
  const has = [...new Set([...facts.amenities, ...(facts.hasBalconyPatio ? [BALCONY] : [])])];
  return (
    <Card id="unit-facts">
      <CardHeader
        title={noun === 'home' ? 'Home facts' : 'Unit facts'}
        action={
          edits && (
            <Action
              icon="edit"
              text="Edit"
              label={`Edit ${noun}`}
              tone="secondary"
              onClick={() => setOpen(true)}
            />
          )
        }
      />
      <dl className={styles.facts}>
        <dt>Bedrooms</dt>
        <dd>{facts.bedrooms ?? '—'}</dd>
        <dt>Bathrooms</dt>
        <dd>{facts.bathrooms ?? '—'}</dd>
        <dt>Size</dt>
        <dd>{facts.squareFeet ? `${facts.squareFeet.toLocaleString('en-US')} sqft` : '—'}</dd>
        <dt>Floor</dt>
        <dd>{facts.floor ?? '—'}</dd>
        {rents && (
          <>
            <dt>Asking rent</dt>
            <dd>{formatMoney(facts.listedRent)}</dd>
            <dt>Market rent</dt>
            <dd>{formatMoney(facts.marketRent)}</dd>
          </>
        )}
        <dt>Amenities</dt>
        <dd>{has.length ? has.map((what) => <Badge key={what}>{what}</Badge>) : '—'}</dd>
      </dl>
      {open &&
        createPortal(
          <EditFacts unitId={unitId} facts={facts} close={() => setOpen(false)} />,
          document.body,
        )}
    </Card>
  );
}

function EditFacts({
  unitId,
  facts,
  close,
}: {
  unitId: string;
  facts: UnitInput;
  close: () => void;
}) {
  const router = useRouter();
  const toast = useToast();
  const noun = nounOf(facts);
  const { save, ...entry } = useEntry<FieldErrors>({
    noun,
    id: unitId,
    onSave: (_, data) => saveFactsAction(unitId, data),
    onSaved: () => {
      flushSync(close);
      toast.success(noun === 'home' ? 'Home saved' : 'Unit saved');
      router.refresh();
    },
  });
  return (
    <SaveDialog title={`Edit ${noun}`} entry={entry} save={save} close={close}>
      <FactFields facts={facts} problems={entry.problems} />
    </SaveDialog>
  );
}

export type PropertyFactsValues = {
  name: string;
  type: 'SINGLE_UNIT' | 'MULTI_UNIT';
  street: string;
  city: string;
  state: string;
  postalCode: string;
  yearBuilt: number | null;
  hasSharedLaundry?: boolean;
  isFloodZone?: boolean;
};

/**
 * Property details are read-only; the workspace header owns the address, type and property-edit
 * entry, so they are not repeated here.
 */
export function PropertyFactsCard({
  initial,
  owner,
  unitSummary,
  rentRoll,
  links,
  footer,
}: {
  initial: PropertyFactsValues;
  /** Whose it is, or how to say so. Left out for somebody whose work that isn't. */
  owner?: ReactNode;
  /** @deprecated Shown in the workspace header. */ address?: string;
  /** @deprecated Shown in the workspace header. */ typeLabel?: string;
  /** Optional; the overview shows units in its header eyebrow and units card instead. */
  unitSummary?: string;
  /** Formatted monthly rent roll, e.g. "$21,400 / month". */
  rentRoll?: string;
  /** Quiet "→" links under the list (returns, pricing). */
  links?: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <Card id="property-facts" className={styles.detailsPanel}>
      <CardHeader title="Property details" />
      <dl className={styles.detailsList}>
        <div>
          <dt>Year built</dt>
          <dd>{initial.yearBuilt ?? '—'}</dd>
        </div>
        {unitSummary && (
          <div>
            <dt>Units</dt>
            <dd>{unitSummary}</dd>
          </div>
        )}
        {owner !== undefined && (
          <div>
            <dt>Owner</dt>
            <dd>{owner}</dd>
          </div>
        )}
        {rentRoll && (
          <div>
            <dt>Rent roll</dt>
            <dd>{rentRoll}</dd>
          </div>
        )}
        {initial.hasSharedLaundry && (
          <div>
            <dt>Shared laundry</dt>
            <dd>Yes</dd>
          </div>
        )}
        {initial.isFloodZone && (
          <div>
            <dt>Flood zone</dt>
            <dd>Yes</dd>
          </div>
        )}
      </dl>
      {links && <div className={styles.detailsLinks}>{links}</div>}
      {footer}
    </Card>
  );
}
