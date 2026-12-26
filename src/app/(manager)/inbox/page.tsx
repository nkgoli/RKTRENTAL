import { InboxView } from '@/components/messages/Inbox';
import { NoticeToast } from '@/components/ui/Toast';
import { requireArea } from '@/lib/auth/access';
import { personOf } from '@/lib/auth/person';
import { sessionChannel } from '@/lib/mail/channel';
import { NOT_SENT } from '@/lib/messages/core';
import { loadInbox } from '@/lib/messages/load';
import { newId } from '@/lib/new-id';

export const dynamic = 'force-dynamic';

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function InboxPage({ searchParams }: { searchParams: SearchParams }) {
  const session = await requireArea('LEASING');
  const asked = await searchParams;
  const one = (name: string) => {
    const value = asked[name];
    return (typeof value === 'string' && value) || undefined;
  };
  const inbox = await loadInbox(
    personOf(session)!,
    { members: one('with'), sent: one('sent'), people: Boolean(one('new') ?? one('everyone')) },
    { mails: async () => (await sessionChannel(session)).mode !== 'off' },
  );
  return (
    <>
      {one('notice') === 'not-sent' && <NoticeToast tone="error" message={NOT_SENT} />}
      <InboxView inbox={inbox} formKey={newId()} />
    </>
  );
}
