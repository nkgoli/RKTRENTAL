import { loadWorkspaceScope, type ScopeFilter } from '@/lib/workspace/scope';
import { unitName } from '@/lib/properties/format';
import look from '../look/look.module.css';
import { Dots } from '../ui/Dots';
import { workspaceTabHref } from './routes';
import type { WorkspaceTab } from './Workspace';
import styles from './scope-line.module.css';

/** The building or home that a page is narrowed to, and the way back to all of them. */
export async function ScopeLine({
  organizationId,
  filter,
  tab,
}: {
  organizationId: string;
  filter: ScopeFilter;
  /** The page of the building about the same. */
  tab: Exclude<WorkspaceTab, 'overview'>;
}) {
  const scope = await loadWorkspaceScope(organizationId, filter);
  if (!scope) return null;
  const { propertyId, propertyName, unitId, unitNumber, unitIsImplicit } = scope;
  return (
    <p className={styles.scope}>
      <a href={workspaceTabHref(propertyId, tab, unitId)}>
        <Dots items={[propertyName, unitNumber && !unitIsImplicit && unitName(unitNumber)]} />
      </a>
      <a className={look.text} href={`/${tab}`}>
        Show all
      </a>
    </p>
  );
}
