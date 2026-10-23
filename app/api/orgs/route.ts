// GET /api/orgs: the organisations the signed-in person belongs to, and the
// current one (V2 Phase 2a). The current organisation is the session's, kept
// on the account; no route takes it from the request (RIGOUR.md rule 12).

import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth';
import { isAuthError } from '@/lib/route-guard';
import { internalError } from '@/lib/http';
import { ensureOrg, orgsOf } from '@/lib/org';

export async function GET(request: NextRequest) {
  try {
    const userId = await requireAuth(request);
    const current = await ensureOrg(userId);
    return NextResponse.json({ success: true, current, orgs: await orgsOf(userId) });
  } catch (error: any) {
    if (isAuthError(error)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    return internalError('orgs', 'Could not read your organisations', error);
  }
}
