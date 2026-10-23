// GET /api/books/readiness?from=YYYY-MM-DD&to=YYYY-MM-DD: the readiness check
// on the organisation's records (V2 Phase 8, RIGOUR.md 4): each field read
// eight ways (source, unit, range, blanks, reconciliation, across plants,
// leakage, unused signal) with its verdict (usable, partial, drifting,
// subset, dead); which capabilities are ready (a forecast model, benchmarks,
// scope 2, labour allocation, product footprints, cash); and the data-gap
// report for each one that is not: the check, what, why, and how to fix it.

import { NextRequest, NextResponse } from 'next/server';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError, isDate } from '@/lib/ledger/http';
import { readiness } from '@/lib/checks/readiness';

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const q = request.nextUrl.searchParams;
    const from = q.get('from');
    const to = q.get('to');
    if (!isDate(from) || !isDate(to) || from > to) return bad('from, to: dates as YYYY-MM-DD, from on or before to');
    const report = await withBooks(caller.userId, caller.org.org_id, (conn) => readiness(conn, caller.org.org_id, { from, to }));
    return NextResponse.json({ success: true, readiness: report });
  } catch (error: any) {
    return booksError(error, 'check the records');
  }
}
