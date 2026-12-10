// POST /api/invitations/peek: what an invitation says, for whoever holds its emailed link (doc 15 R6.6). Body:
// { token }. Nothing is used up. A link that no longer works gets 400 link_dead, the same for every reason. The token
// travels in the body, never the URL, so it is not in any request log.

import { NextRequest, NextResponse } from 'next/server';
import { internalError, readJson } from '@/lib/http';
import { LINK_DEAD, peekInvitation } from '@/lib/org-invitations';

export async function POST(request: NextRequest) {
  try {
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const invitation = await peekInvitation(json.body?.token);
    if (!invitation) return NextResponse.json({ error: LINK_DEAD, code: 'link_dead' }, { status: 400 });
    return NextResponse.json({ success: true, invitation }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error: any) {
    return internalError('invitation peek', 'Could not read the invitation', error);
  }
}
