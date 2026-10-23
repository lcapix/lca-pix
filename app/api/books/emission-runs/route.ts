// GET, POST /api/books/emission-runs: a period's utility energy lines times
// their factors, posted as carbon-only lines on each line's account and cost
// centre, each line once; what has no factor is listed with its reason (V2
// Phase 4). A voided bill's carbon is taken back by the next run.

import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { parseBody } from '@/lib/ledger/requests';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError, isDate } from '@/lib/ledger/http';
import { EmissionRunBody, listEmissionRuns, runEmissions } from '@/lib/carbon/emissions';

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const runs = await withBooks(caller.userId, caller.org.org_id, (conn) => listEmissionRuns(conn, caller.org.org_id));
    return NextResponse.json({ success: true, runs });
  } catch (error: any) {
    return booksError(error, 'read the emission runs');
  }
}

export async function POST(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(EmissionRunBody, json.body);
    if (!parsed.ok) return bad(parsed.error);
    if (!isDate(parsed.data.period_from) || !isDate(parsed.data.period_to)) return bad('period_from, period_to: dates as YYYY-MM-DD');
    const orgId = caller.org.org_id;
    const run = await withBooks(caller.userId, orgId, (conn) => runEmissions(conn, orgId, caller.userId, parsed.data), { overrideReason: parsed.data.override_reason });
    return NextResponse.json({ success: true, run }, { status: 201 });
  } catch (error: any) {
    return booksError(error, 'run the emissions');
  }
}
