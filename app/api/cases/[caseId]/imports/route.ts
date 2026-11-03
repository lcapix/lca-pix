import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/db-helpers';
import { requireAuth } from '@/lib/auth';
import { caseAccessDenied, isAuthError } from '@/lib/route-guard';
import { parseId } from '@/lib/ids';
import { listImportRuns } from '@/lib/import/import-runs';

// GET /api/cases/[caseId]/imports — the imports saved onto a case
// (migrate-230): each file, the kind it was read as, and the review notes the
// reviewer kept. Any member who reaches the case may read them.
export async function GET(request: NextRequest, { params }: { params: Promise<{ caseId: string }> }) {
  try {
    const userId = await requireAuth(request);
    const caseId = parseId((await params).caseId);
    const denied = await caseAccessDenied(userId, caseId, undefined, { notFound: 'Case not found' });
    if (denied) return denied;
    return NextResponse.json({ success: true, imports: await listImportRuns(query, caseId) });
  } catch (error: any) {
    if (isAuthError(error)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    console.error('Case imports error:', error);
    return NextResponse.json({ error: 'Failed to fetch the imports' }, { status: 500 });
  }
}
