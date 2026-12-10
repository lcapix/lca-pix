// GET /api/orgs/invitations: the current organisation's invitations still waiting to be accepted (doc 15 R6.6), for
// its owner or an admin. Each: the email, the role, who invited, when it was sent and when its link stops working.

import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth';
import { internalError } from '@/lib/http';
import { isAuthError } from '@/lib/route-guard';
import { ensureOrg } from '@/lib/org';
import { listInvitations } from '@/lib/org-invitations';
import { secondFactorRefusal } from '@/lib/auth/second-factor';

export async function GET(request: NextRequest) {
  try {
    const userId = await requireAuth(request);
    const org = await ensureOrg(userId);
    if (org.org_role !== 'owner' && org.org_role !== 'admin') {
      return NextResponse.json({ error: "Only the organisation's owner or an admin manages its people" }, { status: 403 });
    }
    const needed = await secondFactorRefusal(userId, org); // R6.11, S-D3
    if (needed) return needed;
    return NextResponse.json({ success: true, invitations: await listInvitations(org.org_id) });
  } catch (error: any) {
    if (isAuthError(error)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    return internalError('org invitations', 'Could not read the invitations', error);
  }
}
