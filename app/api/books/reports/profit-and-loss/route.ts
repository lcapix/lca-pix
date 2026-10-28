// GET /api/books/reports/profit-and-loss?from=YYYY-MM-DD&to=YYYY-MM-DD: income
// and expense for the period, grouped by each account's US GAAP element,
// exact to the cent, one statement per currency (V2 Phase 2f).

import { NextRequest, NextResponse } from 'next/server';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError, isDate } from '@/lib/ledger/http';
import { coverage } from '@/lib/books/coverage';
import { profitAndLoss } from '@/lib/ledger/reports';

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const from = request.nextUrl.searchParams.get('from');
    const to = request.nextUrl.searchParams.get('to');
    if (!isDate(from) || !isDate(to)) return bad('from, to: dates as YYYY-MM-DD');
    if (from > to) return bad('from is after to');
    const { statements, coverage: held } = await withBooks(caller.userId, caller.org.org_id, async (conn) => ({
      statements: await profitAndLoss(conn, caller.org.org_id, from, to),
      coverage: await coverage(conn, caller.org.org_id, from, to),
    }));
    return NextResponse.json({ success: true, statements, coverage: held });
  } catch (error: any) {
    return booksError(error, 'build the profit and loss');
  }
}
