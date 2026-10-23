// GET, POST /api/books/jobs: customer orders (D6, minimal: a customer, a
// quantity, its facility) with what is on each so far: work in process from
// the ledger and the stock issued to it, uncounted carbon flagged (V2
// Phase 3d; Phase 3f adds revenue, hours and margin).

import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { parseBody } from '@/lib/ledger/requests';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError, isDate } from '@/lib/ledger/http';
import { addJob, JobBody, listJobs } from '@/lib/costing/inventory';

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const jobs = await withBooks(caller.userId, caller.org.org_id, (conn) => listJobs(conn, caller.org.org_id));
    return NextResponse.json({ success: true, jobs });
  } catch (error: any) {
    return booksError(error, 'read the jobs');
  }
}

export async function POST(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(JobBody, json.body);
    if (!parsed.ok) return bad(parsed.error);
    if (!isDate(parsed.data.opened_on)) return bad('opened_on: a date as YYYY-MM-DD');
    const orgId = caller.org.org_id;
    const job = await withBooks(caller.userId, orgId, async (conn) => {
      const jobId = await addJob(conn, orgId, parsed.data);
      return (await listJobs(conn, orgId, jobId))[0];
    });
    return NextResponse.json({ success: true, job }, { status: 201 });
  } catch (error: any) {
    return booksError(error, 'add the job');
  }
}
