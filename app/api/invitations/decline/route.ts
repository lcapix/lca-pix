// POST /api/invitations/decline: turn an invitation down (doc 15 R6.6). Body: { token }. No sign-in needed: holding
// the emailed link is enough to say no. The inviter's security log says it was declined.

import { NextRequest, NextResponse } from 'next/server';
import { internalError, readJson } from '@/lib/http';
import { declineInvitation, InvitationError } from '@/lib/org-invitations';

export async function POST(request: NextRequest) {
  try {
    const json = await readJson(request);
    if (!json.ok) return json.response;
    await declineInvitation(json.body?.token, request);
    return NextResponse.json({ success: true });
  } catch (error: any) {
    if (error instanceof InvitationError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    return internalError('invitation decline', 'Could not decline the invitation', error);
  }
}
