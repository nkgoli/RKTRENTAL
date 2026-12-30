import { CompanyForm } from '@/components/company/CompanyForm';
import { PageHeader } from '@/components/shell/PageHeader';
import { requireManagerRole } from '@/lib/auth/access';
import { ownDetails } from '@/lib/auth/own-details';
import { loadCompany } from '@/lib/company/load';

/** Who tenants rent from, as it says on their letters, emails and pages. */
export default async function CompanyPage() {
  const session = await requireManagerRole();
  const [company, own] = await Promise.all([
    loadCompany(session.organizationId),
    ownDetails(session),
  ]);
  return (
    <>
      <PageHeader title="Company" />
      <CompanyForm
        company={{ ...company, name: own?.company ?? company.name }}
        ownName={own?.name ?? session.name}
      />
    </>
  );
}
