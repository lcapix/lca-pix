// GET /api/books/benchmarks?facility_id=N&from=YYYY-MM-DD&to=YYYY-MM-DD[&production_hours=H]:
// a facility's figures from its bills beside DOE ITAC plants of its industry
// assessed from FY2015 on (non-kWh share, energy per dollar of sales, kWh per
// production hour, what it paid per kWh and per MMBtu) (V2 Phase 7), with
// the readiness of the records it reads (Phase 8, RIGOUR.md 4).

import { NextRequest, NextResponse } from 'next/server';
import { parseId } from '@/lib/ids';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError, isDate } from '@/lib/ledger/http';
import { facilityBenchmark } from '@/lib/checks/benchmarks';
import { readinessFor } from '@/lib/checks/readiness';

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const q = request.nextUrl.searchParams;
    const facility = parseId(q.get('facility_id') ?? '');
    const from = q.get('from');
    const to = q.get('to');
    const hours = q.get('production_hours');
    if (!Number.isFinite(facility)) return bad('facility_id: an id');
    if (!isDate(from) || !isDate(to)) return bad('from, to: dates as YYYY-MM-DD');
    if (hours !== null && !/^\d+(\.\d+)?$/.test(hours)) return bad('production_hours: a number');
    const result = await withBooks(caller.userId, caller.org.org_id, async (conn) => {
      const b = await facilityBenchmark(conn, caller.org.org_id, { facility_id: facility, from, to, production_hours: hours === null ? null : Number(hours) });
      return b && { ...b, readiness: await readinessFor(conn, caller.org.org_id, 'benchmarks', { from, to }) };
    });
    if (!result) return bad('Facility not found', 404);
    return NextResponse.json({ success: true, benchmark: result });
  } catch (error: any) {
    return booksError(error, 'benchmark the facility');
  }
}
