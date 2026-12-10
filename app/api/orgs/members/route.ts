// GET, POST /api/orgs/members: who belongs to the current organisation and in
// which role, and adding a person by their account's email (V2 Phase 8): an
// admin, the accountant (the books, not the organisation) or a member. The
// owner or an admin; only the owner makes an admin. V2 sends no email: the
// person signs up first.

import { NextRequest, NextResponse } from 'next/server';
import { RATE_LIMITS, enforceRateLimit } from '@/lib/rate-limit';
import { z } from 'zod';
import { requireAuth } from '@/lib/auth';
import { internalError, readJson } from '@/lib/http';
import { isAuthError } from '@/lib/route-guard';
import { ensureOrg } from '@/lib/org';
import { addMember, listMembers, MemberError } from '@/lib/org-members';
import { parseBody } from '@/lib/ledger/requests';

const Body = z.object({ email: z.string().trim().min(3).max(100), org_role: z.enum(['admin', 'accountant', 'member']) }).strict();
const ONLY = "Only the organisation's owner or an admin manages its people";

export async function GET(request: NextRequest) {
  try {
    const userId = await requireAuth(request);
    const org = await ensureOrg(userId);
    if (org.org_role !== 'owner' && org.org_role !== 'admin') return NextResponse.json({ error: ONLY }, { status: 403 });
    return NextResponse.json({ success: true, members: await listMembers(org.org_id) });
  } catch (error: any) {
    if (isAuthError(error)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    return internalError('org members', 'Could not read the members', error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const userId = await requireAuth(request);
    const org = await ensureOrg(userId);
    if (org.org_role !== 'owner' && org.org_role !== 'admin') return NextResponse.json({ error: ONLY }, { status: 403 });
    // Each email looked up counts (doc 15 gap 8, R6.3): 200 an hour per person, as on a project's people.
    const limited = await enforceRateLimit(RATE_LIMITS.memberLookups, [userId]);
    if (limited) return limited;
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(Body, json.body);
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
    const member = await addMember(org.org_id, { userId, role: org.org_role }, parsed.data, request);
    return NextResponse.json({ success: true, member }, { status: 201 });
  } catch (error: any) {
    if (isAuthError(error)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    if (error instanceof MemberError) return NextResponse.json({ error: error.message }, { status: error.status });
    return internalError('org members', 'Could not add the member', error);
  }
}
