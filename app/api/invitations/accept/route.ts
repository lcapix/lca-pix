// POST /api/invitations/accept: join the organisation an invitation is for (doc 15 R6.6). Body: { token }. Needs a
// sign-in with the invited email as well as the link: the link proves the inbox, the sign-in the account. Joins in
// the invited role (someone already a member keeps theirs) and makes it the organisation they act for.
//   400 link_dead: used, cancelled, replaced, declined or older than 7 days
//   403 wrong_account: signed in with another email

import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth';
import { internalError, readJson } from '@/lib/http';
import { isAuthError } from '@/lib/route-guard';
import { acceptInvitation, InvitationError } from '@/lib/org-invitations';

export async function POST(request: NextRequest) {
  try {
    const userId = await requireAuth(request);
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const org = await acceptInvitation(json.body?.token, userId, request);
    return NextResponse.json({ success: true, org });
  } catch (error: any) {
    if (isAuthError(error)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    if (error instanceof InvitationError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    return internalError('invitation accept', 'Could not accept the invitation', error);
  }
}
