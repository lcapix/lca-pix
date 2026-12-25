// GET /api/books/reports/balance-sheet?as_of=YYYY-MM-DD: assets, liabilities
// and equity at the date, grouped by US GAAP element, with the earnings not
// yet closed into retained earnings, one per currency (V2 Phase 2f). Its
// `difference` is zero, or the books are broken.

import { NextRequest, NextResponse } from 'next/server';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError, isDate } from '@/lib/ledger/http';
import { balanceSheet } from '@/lib/ledger/reports';

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const asOf = request.nextUrl.searchParams.get('as_of');
    if (!isDate(asOf)) return bad('as_of: a date as YYYY-MM-DD');
    const statements = await withBooks(caller.userId, caller.org.org_id, (conn) => balanceSheet(conn, caller.org.org_id, asOf));
    return NextResponse.json({ success: true, statements });
  } catch (error: any) {
    return booksError(error, 'build the balance sheet');
  }
}
