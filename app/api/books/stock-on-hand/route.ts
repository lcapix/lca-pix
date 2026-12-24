// GET /api/books/stock-on-hand?as_of=YYYY-MM-DD: stock by item and location
// at its average cost and carbon, uncounted quantity flagged, and each
// inventory account's stock value against its ledger balance (V2 Phase 3d).

import { NextRequest, NextResponse } from 'next/server';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError, isDate } from '@/lib/ledger/http';
import { onHand } from '@/lib/costing/inventory';

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const asOf = request.nextUrl.searchParams.get('as_of');
    if (asOf !== null && !isDate(asOf)) return bad('as_of: a date as YYYY-MM-DD');
    const result = await withBooks(caller.userId, caller.org.org_id, (conn) => onHand(conn, caller.org.org_id, asOf));
    return NextResponse.json({ success: true, ...result });
  } catch (error: any) {
    return booksError(error, 'read the stock on hand');
  }
}
