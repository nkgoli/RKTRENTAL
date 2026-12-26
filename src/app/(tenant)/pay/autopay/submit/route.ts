import { after } from 'next/server';
import { fromAnotherSite } from '@/lib/auth/same-site';
import { getSession } from '@/lib/auth/server-session';
import { sendAutopayMails } from '@/lib/autopay/mail';
import { AutopayError, setAutopay, stopAutopay } from '@/lib/autopay/settings';
import { takeAutopay } from '@/lib/autopay/take';
import { sessionChannel } from '@/lib/mail/channel';
import { seeOther } from '@/lib/see-other';
import { parseAmountCents } from '@/lib/tenant-pay/core';

export const runtime = 'nodejs';

/** Writes to them once they have their answer. Whatever goes wrong here, the next round sends it. */
const tell = (organizationId: string, autopayId: string) =>
  after(async () => {
    try {
      const channel = await sessionChannel({ organizationId });
      if (channel.mode !== 'off') await sendAutopayMails(organizationId, channel, { autopayId });
    } catch (error) {
      console.error('Autopay email postponed', error);
    }
  });

/** Turns a tenant's autopay on, changes it or turns it off, and goes back to their payments. */
export async function POST(request: Request) {
  const session = await getSession();
  if (session?.role !== 'TENANT' || !session.tenantId) return seeOther('/sign-in');
  if (fromAnotherSite(request)) return new Response(null, { status: 403 });
  const { organizationId, tenantId, name } = session;
  const form = await request.formData();
  const text = (field: string) => String(form.get(field) ?? '').trim();
  const unitId = text('home');
  const again = (problem: string) =>
    seeOther(`/pay/autopay?home=${encodeURIComponent(unitId)}&notice=${problem}`);
  try {
    if (text('stop')) {
      const stopped = await stopAutopay({ organizationId, tenantId, name }, unitId);
      if (stopped) tell(organizationId, stopped.autopayId);
      return seeOther('/pay?notice=autopay-off');
    }
    const { autopayId, leaseIds, change } = await setAutopay(
      { organizationId, tenantId, name },
      {
        unitId,
        daysBefore: /^\d$/.test(text('early')) ? Number(text('early')) : NaN,
        shareCents: text('share') === 'part' ? parseAmountCents(text('amount')) : null,
        rentCents: Number(text('rent')),
        paymentMethodId: text('paymentMethodId'),
      },
    );
    // Rent that is due today doesn't wait for the next round. It is on by now, whatever comes of this.
    if (change) {
      await takeAutopay(organizationId, { leaseIds }).catch((error) =>
        console.error('Autopay could not take a payment', error),
      );
      tell(organizationId, autopayId);
    }
    return seeOther(`/pay?notice=autopay-${change === 'on' ? 'on' : 'saved'}`);
  } catch (error) {
    if (error instanceof AutopayError) return again(error.problem);
    console.error('Autopay could not be saved', error);
    return again('failed');
  }
}
