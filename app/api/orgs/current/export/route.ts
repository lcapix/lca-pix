// GET /api/orgs/current/export: everything the current organisation holds, for
// its owner (V2 Phase 8): every table with its org_id and every table under
// its projects, as JSON Lines (one file per table) in a ZIP with a manifest
// of counts. Secrets (tokens, passwords) are left out, said so in the
// manifest. The owner only: it carries wages and every member's work.

import { NextRequest, NextResponse } from 'next/server';
import { enforceRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { requireAuth } from '@/lib/auth';
import { internalError } from '@/lib/http';
import { isAuthError } from '@/lib/route-guard';
import { ensureOrg, withOrg } from '@/lib/org';
import { exportOrg } from '@/lib/org-data';

export async function GET(request: NextRequest) {
  try {
    const userId = await requireAuth(request);
    // Per person, a limit on exports (SECURITY_PLAN.md S7).
    const limited = await enforceRateLimit(RATE_LIMITS.exports, [userId]);
    if (limited) return limited;
    const org = await ensureOrg(userId);
    if (org.org_role !== 'owner') return NextResponse.json({ error: "Only the organisation's owner exports all of its data" }, { status: 403 });
    const out = await withOrg(org.org_id, (conn) => exportOrg(conn as any, org.org_id));
    return new NextResponse(new Uint8Array(out.zip), {
      status: 200,
      headers: { 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="organisation-${org.org_id}-export.zip"` },
    });
  } catch (error: any) {
    if (isAuthError(error)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    return internalError('org export', 'Could not export the organisation', error);
  }
}
