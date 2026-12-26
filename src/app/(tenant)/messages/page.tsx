import { notFound } from 'next/navigation';
import { TenantMessages } from '@/components/messages/TenantMessages';
import { NoticeToast } from '@/components/ui/Toast';
import { requireTenantRole } from '@/lib/auth/access';
import { personOf } from '@/lib/auth/person';
import { NOT_SENT } from '@/lib/messages/core';
import { loadInbox } from '@/lib/messages/load';
import { newId } from '@/lib/new-id';
import { own } from '@/lib/own';
import { managerContact } from '@/lib/tenant-portal';

export const dynamic = 'force-dynamic';

type SearchParams = Promise<Record<string, string | string[] | undefined>>;
/** What the button that led here is about. They can write it differently. */
const ASKS = { renew: 'I’d like to renew my lease.' };

export default async function TenantMessagesPage({ searchParams }: { searchParams: SearchParams }) {
  const person = personOf(await requireTenantRole());
  if (!person) notFound();
  const { with: asked, ask, notice } = await searchParams;
  const [inbox, manager] = await Promise.all([
    loadInbox(person, { members: typeof asked === 'string' ? asked : undefined }),
    managerContact(person.organizationId),
  ]);
  return (
    <>
      {notice === 'not-sent' && <NoticeToast tone="error" message={NOT_SENT} />}
      <TenantMessages
        inbox={inbox}
        manager={manager.name}
        formKey={newId()}
        text={typeof ask === 'string' ? own(ASKS, ask) : undefined}
      />
    </>
  );
}
