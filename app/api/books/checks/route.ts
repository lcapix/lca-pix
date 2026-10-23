// GET /api/books/checks?from=YYYY-MM-DD&to=YYYY-MM-DD: the ledger checks for a
// period: missing months, bills far from their peers or their meter's own,
// a customer's parts on a closed job, stock below zero; each finding says the
// check, what happened, why and how to fix it (V2 Phase 7).

import { NextRequest, NextResponse } from 'next/server';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError, isDate } from '@/lib/ledger/http';
import { ledgerChecks } from '@/lib/checks/ledger-checks';

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const q = request.nextUrl.searchParams;
    const from = q.get('from');
    const to = q.get('to');
    if (!isDate(from) || !isDate(to)) return bad('from, to: dates as YYYY-MM-DD');
    const checks = await withBooks(caller.userId, caller.org.org_id, (conn) => ledgerChecks(conn, caller.org.org_id, { from, to }));
    return NextResponse.json({ success: true, checks });
  } catch (error: any) {
    return booksError(error, 'check the ledger');
  }
}
