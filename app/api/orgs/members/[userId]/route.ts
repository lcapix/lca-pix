// PATCH, DELETE /api/orgs/members/[userId]: change a member's role (admin,
// accountant, member) or remove them (V2 Phase 8). The owner's role never
// changes here and the owner is never removed; only the owner makes or
// unmakes an admin. Each change is in the audit log.

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAuth } from '@/lib/auth';
import { internalError, readJson } from '@/lib/http';
import { isAuthError } from '@/lib/route-guard';
import { parseId } from '@/lib/ids';
import { ensureOrg } from '@/lib/org';
import { changeRole, MemberError, removeMember } from '@/lib/org-members';
import { parseBody } from '@/lib/ledger/requests';
import { secondFactorRefusal } from '@/lib/auth/second-factor';

const Body = z.object({ org_role: z.enum(['admin', 'accountant', 'member']) }).strict();
const ONLY = "Only the organisation's owner or an admin manages its people";
type Ctx = { params: Promise<{ userId: string }> };

async function caller(request: NextRequest) {
  const userId = await requireAuth(request);
  const org = await ensureOrg(userId);
  return { userId, org };
}

export async function PATCH(request: NextRequest, { params }: Ctx) {
  try {
    const { userId, org } = await caller(request);
    if (org.org_role !== 'owner' && org.org_role !== 'admin') return NextResponse.json({ error: ONLY }, { status: 403 });
    const needed = await secondFactorRefusal(userId, org); // R6.11, S-D3
    if (needed) return needed;
    const target = parseId((await params).userId);
    if (!Number.isFinite(target)) return NextResponse.json({ error: 'userId: an id' }, { status: 400 });
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(Body, json.body);
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
    const member = await changeRole(org.org_id, { userId, role: org.org_role }, target, parsed.data.org_role, request);
    return NextResponse.json({ success: true, member });
  } catch (error: any) {
    if (isAuthError(error)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    if (error instanceof MemberError) return NextResponse.json({ error: error.message }, { status: error.status });
    return internalError('org members', 'Could not change the role', error);
  }
}

export async function DELETE(request: NextRequest, { params }: Ctx) {
  try {
    const { userId, org } = await caller(request);
    if (org.org_role !== 'owner' && org.org_role !== 'admin') return NextResponse.json({ error: ONLY }, { status: 403 });
    const needed = await secondFactorRefusal(userId, org); // R6.11, S-D3
    if (needed) return needed;
    const target = parseId((await params).userId);
    if (!Number.isFinite(target)) return NextResponse.json({ error: 'userId: an id' }, { status: 400 });
    await removeMember(org.org_id, { userId, role: org.org_role }, target, request);
    return NextResponse.json({ success: true });
  } catch (error: any) {
    if (isAuthError(error)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    if (error instanceof MemberError) return NextResponse.json({ error: error.message }, { status: error.status });
    return internalError('org members', 'Could not remove the member', error);
  }
}
