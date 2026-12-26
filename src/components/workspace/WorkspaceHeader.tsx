'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Icon } from '@/components/shell/Icons';
import { useMember } from '@/components/shell/member';
import { ActionGlyph, Badge, Cover } from '@/components/ui';
import { Dots } from '@/components/ui/Dots';
import type { BadgeTone } from '@/components/ui';
import { mayOpen } from '@/lib/auth/areas';
import { everyonePath } from '@/lib/messages/core';
import type { WorkspaceScope, WorkspaceUnit } from './Workspace';
import { UnitSwitcher } from './UnitSwitcher';
import styles from './Workspace.module.css';
import { unitName } from '@/lib/properties/format';

function isMultiUnit(scope: WorkspaceScope) {
  return scope.activeUnitCount !== 1 && scope.propertyType !== 'SINGLE_UNIT';
}

function statusLabel(scope: WorkspaceScope) {
  if (scope.propertyArchived) return 'Archived';
  if (!scope.unitId) return 'Active';
  return (
    (
      {
        OCCUPIED: 'Occupied',
        VACANT: 'Vacant',
        TURNOVER: 'Turnover',
        ARCHIVED: 'Archived',
      } as Record<string, string>
    )[scope.unitStatus ?? ''] ?? 'Active'
  );
}

const statusTone: Record<string, BadgeTone> = {
  Active: 'success',
  Occupied: 'success',
  Vacant: 'neutral',
  Turnover: 'neutral',
  Archived: 'neutral',
};

function MapPin() {
  return (
    <svg
      focusable="false"
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21Z" />
      <circle cx="12" cy="9.5" r="2.5" />
    </svg>
  );
}

export function WorkspaceHeader({
  scope,
  units,
  coverSrc,
}: {
  scope: WorkspaceScope;
  units: WorkspaceUnit[];
  coverSrc?: string;
}) {
  const searchParams = useSearchParams();
  const selectedUnit = units.find((unit) => unit.id === searchParams.get('unit'));
  const current = selectedUnit
    ? {
        ...scope,
        unitId: selectedUnit.id,
        unitNumber: selectedUnit.number,
        unitIsImplicit: selectedUnit.isImplicit,
        unitStatus: selectedUnit.status,
      }
    : scope;
  const unitScoped = !!current.unitId && !current.unitIsImplicit;
  const unit = unitScoped ? unitName(current.unitNumber ?? '') : null;
  const title = unit ? `${current.propertyName} · ${unit}` : current.propertyName;
  const status = statusLabel(current);
  const multiUnit = isMultiUnit(scope);
  const editHref = `/properties/${scope.propertyId}/edit`;
  const who = useMember();
  const edits = mayOpen(who, editHref);
  const lived = units.filter(({ status }) => status === 'OCCUPIED').length;
  const writes = !unitScoped && lived > 1 && mayOpen(who, '/inbox');

  return (
    <header className={styles.header} data-workspace-header="true">
      <nav className={styles.breadcrumbs} aria-label="Breadcrumb">
        <Link href="/properties">Homes</Link>
        {unitScoped && (
          <>
            <span aria-hidden="true">/</span>
            <Link href={`/properties/${scope.propertyId}`}>{scope.propertyName}</Link>
          </>
        )}
        <span aria-hidden="true">/</span>
        <span aria-current="page">{unit ?? title}</span>
      </nav>
      <div className={styles.headRow}>
        <div className={styles.identity}>
          {coverSrc && (
            <div className={styles.cover}>
              <Cover src={coverSrc} />
            </div>
          )}
          <div className={styles.headerCopy}>
            <div className={styles.titleLine}>
              <h1>
                <Dots items={title} />
              </h1>
              <Badge tone={statusTone[status] ?? 'neutral'}>{status}</Badge>
            </div>
            {/* The address lives here once; overview cards do not repeat it. */}
            {scope.propertyAddress && (
              <p className={styles.address}>
                <MapPin />
                <span>{scope.propertyAddress}</span>
              </p>
            )}
          </div>
        </div>
        <div className={styles.headerActions}>
          {multiUnit && <UnitSwitcher propertyName={scope.propertyName} units={units} />}
          {writes && (
            <Link
              className="btn btn-secondary"
              href={everyonePath(scope.propertyId)}
              aria-label="Message everyone"
            >
              <Icon name="mail" />
              <span>Message everyone</span>
            </Link>
          )}
          {edits && (
            <Link className="btn btn-secondary" href={editHref} aria-label="Edit property">
              <ActionGlyph name="edit" />
              <span>Edit property</span>
            </Link>
          )}
        </div>
      </div>
    </header>
  );
}
