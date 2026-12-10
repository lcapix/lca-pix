// POST /api/orgs/current/export { password }: everything the current
// organisation holds, for its owner (V2 Phase 8): every table with its org_id
// and every table under its projects, as JSON Lines (one file per table) in a
// ZIP with a manifest of counts. Secrets (tokens, passwords) are left out,
// said so in the manifest. The owner only: it carries wages and every
// member's work. A POST since R6.10 (doc 15 gap 4): the owner types their
// password again (lib/auth/confirm.ts), so a session alone cannot carry the
// company away. GET answers 405 with the way to do it.

import { NextRequest, NextResponse } from 'next/server';
import { enforceRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { requireAuth } from '@/lib/auth';
import { internalError } from '@/lib/http';
import { isAuthError } from '@/lib/route-guard';
import { ensureOrg, withOrg } from '@/lib/org';
import { exportOrg } from '@/lib/org-data';
import { confirmIdentity } from '@/lib/auth/confirm';
import { readJson } from '@/lib/http';
import { secondFactorRefusal } from '@/lib/auth/second-factor';

export async function GET() {
  return NextResponse.json(
    { error: 'Exporting the organisation asks for your password: send it with POST.' },
    { status: 405, headers: { Allow: 'POST' } },
  );
}

export async function POST(request: NextRequest) {
  try {
    const userId = await requireAuth(request);
    // Per person, a limit on exports (SECURITY_PLAN.md S7).
    const limited = await enforceRateLimit(RATE_LIMITS.exports, [userId]);
    if (limited) return limited;
    const org = await ensureOrg(userId);
    if (org.org_role !== 'owner') return NextResponse.json({ error: "Only the organisation's owner exports all of its data" }, { status: 403 });
    const needed = await secondFactorRefusal(userId, org); // R6.11, S-D3
    if (needed) return needed;
    // An account that signs in with Google has no password to send, so the body may be empty.
    const json = await readJson(request, { optional: true });
    if (!json.ok) return json.response;
    const unconfirmed = await confirmIdentity(request, userId, json.body?.password, 'export_company');
    if (unconfirmed) return unconfirmed;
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
