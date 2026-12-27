import { RulesView } from '@/components/rules/RulesView';
import { requireArea } from '@/lib/auth/access';
import { sessionChannel } from '@/lib/mail/channel';
import { loadRules } from '@/lib/rules/load';

export const dynamic = 'force-dynamic';

export default async function HouseRulesPage() {
  const session = await requireArea('LEASING');
  const { mode } = await sessionChannel(session);
  return <RulesView page={await loadRules(session.organizationId, { email: mode !== 'off' })} />;
}
