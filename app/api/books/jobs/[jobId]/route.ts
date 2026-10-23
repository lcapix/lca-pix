// GET /api/books/jobs/{jobId}: one job with its cost, revenue and margin by
// currency, work in process, its hours (charged and not, rework) and the
// stock and customer's material on it (V2 Phase 3f). Another organisation's
// job is not found.

import { NextRequest, NextResponse } from 'next/server';
import { parseId } from '@/lib/ids';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError } from '@/lib/ledger/http';
import { listHours, listJobs } from '@/lib/costing/jobs';

const NOT_FOUND = 'Job not found';

export async function GET(request: NextRequest, { params }: { params: Promise<{ jobId: string }> }) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const jobId = parseId((await params).jobId);
    if (!Number.isFinite(jobId)) return bad(NOT_FOUND, 404);
    const orgId = caller.org.org_id;
    const found = await withBooks(caller.userId, orgId, async (conn) => {
      const [job] = await listJobs(conn, orgId, jobId);
      return job ? { job, hours: await listHours(conn, orgId, jobId) } : null;
    });
    if (!found) return bad(NOT_FOUND, 404);
    return NextResponse.json({ success: true, ...found });
  } catch (error: any) {
    return booksError(error, 'read the job');
  }
}
