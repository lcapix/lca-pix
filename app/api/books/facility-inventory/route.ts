// GET /api/books/facility-inventory?from=YYYY-MM-DD&to=YYYY-MM-DD[&facility_id=N]:
// scope 1, scope 2 (location-based) and scope 3 category 1 for a period, by
// activity, with what is uncounted and why, never counted as zero (V2 Phase 4).

import { NextRequest, NextResponse } from 'next/server';
import { parseId } from '@/lib/ids';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError, isDate } from '@/lib/ledger/http';
import { facilityInventory } from '@/lib/carbon/emissions';

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const q = request.nextUrl.searchParams;
    const from = q.get('from');
    const to = q.get('to');
    if (!isDate(from) || !isDate(to)) return bad('from, to: dates as YYYY-MM-DD');
    const rawFacility = q.get('facility_id');
    const facility = rawFacility === null ? null : parseId(rawFacility);
    if (facility !== null && !Number.isFinite(facility)) return bad('facility_id: an id');
    const inventory = await withBooks(caller.userId, caller.org.org_id, (conn) => facilityInventory(conn, caller.org.org_id, { from, to, facility_id: facility }));
    return NextResponse.json({ success: true, inventory });
  } catch (error: any) {
    return booksError(error, 'read the facility inventory');
  }
}
