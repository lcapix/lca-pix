// GET /api/books/reports/cash-flow?from=&to=: the indirect cash-flow
// statement, with the direct-method cross-check (V2 Phase 9c, ASC 230).

import { NextRequest, NextResponse } from 'next/server';
import { cashFlow } from '@/lib/ledger/cash-flow';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError, isDate } from '@/lib/ledger/http';

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const from = request.nextUrl.searchParams.get('from');
    const to = request.nextUrl.searchParams.get('to');
    if (!isDate(from) || !isDate(to)) return bad('from, to: dates as YYYY-MM-DD');
    if (from > to) return bad('from is after to');
    const statements = await withBooks(caller.userId, caller.org.org_id, (conn) => cashFlow(conn, caller.org.org_id, from, to));
    return NextResponse.json({ success: true, statements });
  } catch (error: any) {
    return booksError(error, 'build the cash-flow statement');
  }
}
