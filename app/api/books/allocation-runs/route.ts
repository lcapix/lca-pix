// GET, POST /api/books/allocation-runs: run the allocation for a period (V2
// Phase 3b and 3c): the ledger's expense by centre (or kg CO2e for carbon),
// moved by the active rules in order, with each centre's activity rate and
// unused capacity; kept as it came out. `reconciled` is false when the centres
// do not add back to the ledger in every currency (a bug, shown).

import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { parseBody } from '@/lib/ledger/requests';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError } from '@/lib/ledger/http';
import { listRuns, runAllocation, RunBody } from '@/lib/costing/runs';

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const runs = await withBooks(caller.userId, caller.org.org_id, (conn) => listRuns(conn, caller.org.org_id));
    return NextResponse.json({ success: true, runs });
  } catch (error: any) {
    return booksError(error, 'read the allocation runs');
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
    const orgId = caller.org.org_id;
    const run = await withBooks(caller.userId, orgId, (conn) => runAllocation(conn, orgId, caller.userId, parsed.data));
    return NextResponse.json({ success: true, run }, { status: 201 });
  } catch (error: any) {
    return booksError(error, 'run the allocation');
  }
}
