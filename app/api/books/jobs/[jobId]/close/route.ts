// POST /api/books/jobs/{jobId}/close: close a job. Its work in process moves
// to jobs delivered, cost and carbon, centre by centre; refused while hours on
// it are not charged (V2 Phase 3f). Another organisation's job is not found.

import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { parseId } from '@/lib/ids';
import { parseBody } from '@/lib/ledger/requests';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError, isDate } from '@/lib/ledger/http';
import { CloseBody, closeJob, listJobs } from '@/lib/costing/jobs';

const NOT_FOUND = 'Job not found';

export async function POST(request: NextRequest, { params }: { params: Promise<{ jobId: string }> }) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const jobId = parseId((await params).jobId);
    if (!Number.isFinite(jobId)) return bad(NOT_FOUND, 404);
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(CloseBody, json.body);
    if (!parsed.ok) return bad(parsed.error);
    if (!isDate(parsed.data.date)) return bad('date: a date as YYYY-MM-DD');
    const orgId = caller.org.org_id;
    const done = await withBooks(
      caller.userId,
      orgId,
      async (conn) => ((await closeJob(conn, orgId, caller.userId, jobId, parsed.data)) === null ? null : (await listJobs(conn, orgId, jobId))[0]),
      { overrideReason: parsed.data.override_reason },
    );
    if (!done) return bad(NOT_FOUND, 404);
    return NextResponse.json({ success: true, job: done });
  } catch (error: any) {
    return booksError(error, 'close the job');
  }
}
