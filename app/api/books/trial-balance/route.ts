// GET /api/books/trial-balance?as_of=YYYY-MM-DD: every account's debits,
// credits and balance by currency, exact to the cent, and what they net to
// (zero, or the books are broken) (V2 Phase 2c).

import { NextRequest, NextResponse } from 'next/server';
import { trialBalance, withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError, isDate } from '@/lib/ledger/http';

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const asOf = request.nextUrl.searchParams.get('as_of');
    if (asOf && !isDate(asOf)) return bad('as_of: a date as YYYY-MM-DD');
    const tb = await withBooks(caller.userId, caller.org.org_id, (conn) => trialBalance(conn, caller.org.org_id, asOf ?? undefined));
    return NextResponse.json({ success: true, as_of: asOf, ...tb });
  } catch (error: any) {
    return booksError(error, 'read the trial balance');
  }
}
