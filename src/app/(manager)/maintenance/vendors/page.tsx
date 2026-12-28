import { PageHeader } from '@/components/shell/PageHeader';
import { requireArea } from '@/lib/auth/access';
import { loadVendors } from '@/lib/maintenance/vendors';
import people from '../../tenants/tenants.module.css';
import { VendorList } from './VendorList';

export default async function VendorsPage({
  searchParams,
}: {
  searchParams: Promise<{ add?: string }>;
}) {
  const [{ organizationId }, { add }] = await Promise.all([requireArea('REPAIRS'), searchParams]);
  return (
    <div className={people.scope}>
      <PageHeader title="Vendors" back={{ href: '/maintenance', label: 'Repairs' }} />
      <VendorList vendors={await loadVendors(organizationId)} adding={add === '1'} />
    </div>
  );
}
