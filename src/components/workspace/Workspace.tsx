import { WorkspaceHeader } from './WorkspaceHeader';
import { WorkspaceTabs } from './WorkspaceTabs';

/** Documents remains a legacy route value for scoped callers, but is not a visible tab. */
export type WorkspaceTab = 'overview' | 'listing' | 'applications' | 'leases' | 'payments' | 'returns' | 'maintenance' | 'documents' | 'media';

export type WorkspaceScope = {
  propertyId: string;
  propertyName: string;
  propertyType: string;
  propertyArchived?: boolean;
  propertyAddress?: string;
  activeUnitCount?: number;
  unitId?: string;
  unitNumber?: string;
  unitIsImplicit?: boolean;
  unitStatus?: string;
};

export type WorkspaceUnit = { id: string; number: string; isImplicit: boolean; status: string };
export type WorkspaceAction = { label: string; href: string; primary?: boolean };

export function Workspace({ scope, units = [], activeTab, coverSrc }: {
  scope: WorkspaceScope;
  units?: WorkspaceUnit[];
  activeTab?: WorkspaceTab;
  coverSrc?: string;
}) {
  return <>
    <WorkspaceHeader scope={scope} units={units} coverSrc={coverSrc} />
    <WorkspaceTabs propertyId={scope.propertyId} unitId={scope.unitId} activeTab={activeTab} />
  </>;
}
