// GET /api/books/initiatives/{initiativeId}?as_of=YYYY-MM-DD: one initiative's
// budget, committed, actual, forecast at completion, variance, savings and
// payback (V2 Phase 5). Another organisation's initiative is not found.

import { NextRequest, NextResponse } from 'next/server';
import { parseId } from '@/lib/ids';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError, isDate } from '@/lib/ledger/http';
import { initiativeSummary } from '@/lib/projects/initiatives';

const NOT_FOUND = 'Initiative not found';

export async function GET(request: NextRequest, { params }: { params: Promise<{ initiativeId: string }> }) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const id = parseId((await params).initiativeId);
    if (!Number.isFinite(id)) return bad(NOT_FOUND, 404);
    const asOf = request.nextUrl.searchParams.get('as_of');
    if (asOf !== null && !isDate(asOf)) return bad('as_of: a date as YYYY-MM-DD');
    const initiative = await withBooks(caller.userId, caller.org.org_id, (conn) => initiativeSummary(conn, caller.org.org_id, id, asOf));
    if (!initiative) return bad(NOT_FOUND, 404);
    return NextResponse.json({ success: true, initiative });
  } catch (error: any) {
    return booksError(error, 'read the initiative');
  }
}
