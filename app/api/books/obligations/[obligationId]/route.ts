// GET /api/books/obligations/{obligationId}?as_of=YYYY-MM-DD&rate=0.05[&horizon_years=N]:
// the obligation's schedule and present value as of a date at a rate; with no
// end the data supports, values over horizons, none of them an end date
// (V2 Phase 5). Another organisation's obligation is not found.

import { NextRequest, NextResponse } from 'next/server';
import { parseId } from '@/lib/ids';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError, isDate } from '@/lib/ledger/http';
import { listObligations, value } from '@/lib/projects/obligations';

const NOT_FOUND = 'Obligation not found';

export async function GET(request: NextRequest, { params }: { params: Promise<{ obligationId: string }> }) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const id = parseId((await params).obligationId);
    if (!Number.isFinite(id)) return bad(NOT_FOUND, 404);
    const q = request.nextUrl.searchParams;
    const asOf = q.get('as_of') ?? new Date().toISOString().slice(0, 10);
    const rate = q.get('rate');
    const horizon = q.get('horizon_years');
    if (!isDate(asOf)) return bad('as_of: a date as YYYY-MM-DD');
    if (rate === null || !/^\d+(\.\d+)?$/.test(rate)) return bad('rate: a discount rate as a fraction, such as 0.05');
    if (horizon !== null && !/^[1-9]\d?$/.test(horizon)) return bad('horizon_years: whole years, 1 to 99');
    const [o] = await withBooks(caller.userId, caller.org.org_id, (conn) => listObligations(conn, caller.org.org_id, id));
    if (!o) return bad(NOT_FOUND, 404);
    return NextResponse.json({ success: true, obligation: o, value: value(o, { as_of: asOf, rate, horizon_years: horizon === null ? null : Number(horizon) }) });
  } catch (error: any) {
    return booksError(error, 'value the obligation');
  }
}
