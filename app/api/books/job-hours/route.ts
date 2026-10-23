// GET, POST /api/books/job-hours: time on a job at a cost centre in its
// driver (a job ticket), rework at the shop's own cost marked; charged once,
// at a cost run's activity rate (V2 Phase 3f).

import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { parseId } from '@/lib/ids';
import { parseBody } from '@/lib/ledger/requests';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError, isDate } from '@/lib/ledger/http';
import { addHours, HoursBody, listHours } from '@/lib/costing/jobs';

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const raw = request.nextUrl.searchParams.get('job_id');
    const jobId = raw === null ? null : parseId(raw);
    if (jobId !== null && !Number.isFinite(jobId)) return bad('job_id: an id');
    const hours = await withBooks(caller.userId, caller.org.org_id, (conn) => listHours(conn, caller.org.org_id, jobId));
    return NextResponse.json({ success: true, hours });
  } catch (error: any) {
    return booksError(error, 'read the job hours');
  }
}

export async function POST(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(HoursBody, json.body);
    if (!parsed.ok) return bad(parsed.error);
    if (!isDate(parsed.data.work_date)) return bad('work_date: a date as YYYY-MM-DD');
    const orgId = caller.org.org_id;
    const hours = await withBooks(caller.userId, orgId, async (conn) => {
      await addHours(conn, orgId, caller.userId, parsed.data);
      return listHours(conn, orgId, parsed.data.job_id);
    });
    return NextResponse.json({ success: true, hours }, { status: 201 });
  } catch (error: any) {
    return booksError(error, 'record the job hours');
  }
}
