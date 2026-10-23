// GET, POST /api/books/job-charges: hours charged to jobs at a cost run's
// activity rates, once each: work in process on the job against production
// cost applied to jobs on the centre, so the centre keeps its unused capacity
// (V2 Phase 3f).

import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { parseBody } from '@/lib/ledger/requests';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError } from '@/lib/ledger/http';
import { ChargeBody, chargeJobs, listCharges } from '@/lib/costing/jobs';

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const charges = await withBooks(caller.userId, caller.org.org_id, (conn) => listCharges(conn, caller.org.org_id));
    return NextResponse.json({ success: true, charges });
  } catch (error: any) {
    return booksError(error, 'read the job charges');
  }
}

export async function POST(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(ChargeBody, json.body);
    if (!parsed.ok) return bad(parsed.error);
    const orgId = caller.org.org_id;
    const charge = await withBooks(caller.userId, orgId, (conn) => chargeJobs(conn, orgId, caller.userId, parsed.data), { overrideReason: parsed.data.override_reason });
    if (!charge) return bad('Allocation run not found', 404);
    return NextResponse.json({ success: true, charge }, { status: 201 });
  } catch (error: any) {
    return booksError(error, 'charge the hours');
  }
}
