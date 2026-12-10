// DELETE /api/orgs/invitations/[invitationId]: cancel an invitation still waiting (doc 15 R6.6). Its link stops
// working. The owner or an admin; only the owner cancels an invitation to be an admin.

import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth';
import { internalError } from '@/lib/http';
import { isAuthError } from '@/lib/route-guard';
import { parseId } from '@/lib/ids';
import { ensureOrg } from '@/lib/org';
import { MemberError } from '@/lib/org-members';
import { cancelInvitation } from '@/lib/org-invitations';
import { secondFactorRefusal } from '@/lib/auth/second-factor';

type Ctx = { params: Promise<{ invitationId: string }> };

export async function DELETE(request: NextRequest, { params }: Ctx) {
  try {
    const userId = await requireAuth(request);
    const org = await ensureOrg(userId);
    if (org.org_role !== 'owner' && org.org_role !== 'admin') {
      return NextResponse.json({ error: "Only the organisation's owner or an admin manages its people" }, { status: 403 });
    }
    const needed = await secondFactorRefusal(userId, org); // R6.11, S-D3
    if (needed) return needed;
    const id = parseId((await params).invitationId);
    if (!id) return NextResponse.json({ error: 'No open invitation with that id' }, { status: 404 });
    await cancelInvitation(org.org_id, { userId, role: org.org_role }, id, request);
    return NextResponse.json({ success: true });
  } catch (error: any) {
    if (isAuthError(error)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    if (error instanceof MemberError) return NextResponse.json({ error: error.message }, { status: error.status });
    return internalError('org invitations', 'Could not cancel the invitation', error);
  }
}
