import { after, NextRequest, NextResponse } from 'next/server';
import { completeInvitation } from '@/lib/applications/invitations';
import { invitationBody, invitationFailure } from '@/lib/applications/http';
import { tellApplication } from '@/lib/listings/news';
import { originOf } from '@/lib/mail/origin';

export async function POST(request: NextRequest) {
  try {
    const { application, ...result } = await completeInvitation(await invitationBody(request));
    if (application) {
      const origin = originOf(request.headers);
      after(() => tellApplication(application, { origin }));
    }
    return NextResponse.json(result, {
      headers: { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' },
    });
  } catch (error) {
    return invitationFailure(error);
  }
}
