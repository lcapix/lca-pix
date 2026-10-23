// GET, POST /api/books/depreciation-runs: the management book's postings by
// period end, and a run through a date: every month (or span of usage) due
// and not yet posted, one entry per period end, depreciation expense on each
// asset's cost centre against accumulated depreciation. Repeating a run posts
// nothing twice; an asset by usage with none recorded waits, said so (V2
// Phase 3e).

import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { parseBody } from '@/lib/ledger/requests';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError, isDate } from '@/lib/ledger/http';
import { listDepreciation, RunBody, runDepreciation } from '@/lib/costing/assets';

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const depreciation = await withBooks(caller.userId, caller.org.org_id, (conn) => listDepreciation(conn, caller.org.org_id));
    return NextResponse.json({ success: true, depreciation });
  } catch (error: any) {
    return booksError(error, 'read the depreciation');
  }
}

export async function POST(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(RunBody, json.body);
    if (!parsed.ok) return bad(parsed.error);
    if (!isDate(parsed.data.through)) return bad('through: a date as YYYY-MM-DD');
    const orgId = caller.org.org_id;
    const run = await withBooks(caller.userId, orgId, (conn) => runDepreciation(conn, orgId, parsed.data), { overrideReason: parsed.data.override_reason });
    return NextResponse.json({ success: true, run }, { status: 201 });
  } catch (error: any) {
    return booksError(error, 'run the depreciation');
  }
}
