// GET /api/cases/[caseId]/changes: step-level changes ranked by what they do
// to climate impact and to cost (Magic Insights, 2026-10-22). Each one is
// worked out by the real engine inside a transaction that is rolled back
// (lib/changes/what-if), so nothing is written. Anyone who can read the case
// may ask; the engine runs once per candidate, so it has its own rate limit.

import { NextRequest, NextResponse } from 'next/server';
import { queryOne } from '@/lib/db-helpers';
import { getPool } from '@/lib/db';
import { requireAuth } from '@/lib/auth';
import { caseAccessDenied, isAuthError } from '@/lib/route-guard';
import { parseId } from '@/lib/ids';
import { internalError } from '@/lib/http';
import { enforceRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { canonicalizeRegion } from '@/lib/factor-selection';
import { canonicalMethod } from '@/lib/run-snapshot';
import { whatIf } from '@/lib/changes/what-if';

export async function GET(request: NextRequest, { params }: { params: Promise<{ caseId: string }> }) {
  try {
    const userId = await requireAuth(request);
    const caseId = parseId((await params).caseId);
    const denied = await caseAccessDenied(userId, caseId, undefined, { notFound: 'Case not found' });
    if (denied) return denied;
    const limited = await enforceRateLimit(RATE_LIMITS.changes, [userId]);
    if (limited) return limited;

    // The study's method and the case's region: what a run would use.
    const scope = await queryOne<any>(
      `SELECT c.region_code AS case_region, p.lcia_method, p.region_code AS project_region
         FROM case_table c JOIN project p ON p.project_id = c.project_id WHERE c.case_id = ?`,
      [caseId],
    );
    const method = canonicalMethod(scope?.lcia_method || 'CML 2001') ?? 'CML 2001';
    const region = canonicalizeRegion(scope?.case_region || scope?.project_region || 'Global');

    const conn = await getPool().getConnection();
    try {
      await conn.beginTransaction();
      const result = await whatIf(conn, caseId, { method, regionCode: region });
      return NextResponse.json({ success: true, method, region, ...result });
    } finally {
      // Every change was tried under a savepoint; nothing of it is kept.
      try {
        await conn.rollback();
      } finally {
        conn.release();
      }
    }
  } catch (error: any) {
    if (isAuthError(error)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    return internalError('changes', 'Could not work out the changes', error);
  }
}
