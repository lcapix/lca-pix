// GET, POST /api/books/initiatives: improvements, capital purchases and
// compliance projects, each with its budget (the revision approved before
// the date asked, ?as_of=), committed, actual, estimate to complete, forecast
// at completion, variance, savings and payback (V2 Phase 5).

import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { parseBody } from '@/lib/ledger/requests';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError, isDate } from '@/lib/ledger/http';
import { addInitiative, InitiativeBody, initiativeSummary, listInitiatives } from '@/lib/projects/initiatives';

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const asOf = request.nextUrl.searchParams.get('as_of');
    if (asOf !== null && !isDate(asOf)) return bad('as_of: a date as YYYY-MM-DD');
    const initiatives = await withBooks(caller.userId, caller.org.org_id, (conn) => listInitiatives(conn, caller.org.org_id, asOf));
    return NextResponse.json({ success: true, initiatives });
  } catch (error: any) {
    return booksError(error, 'read the initiatives');
  }
}

export async function POST(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(InitiativeBody, json.body);
    if (!parsed.ok) return bad(parsed.error);
    const orgId = caller.org.org_id;
    const initiative = await withBooks(caller.userId, orgId, async (conn) => initiativeSummary(conn, orgId, await addInitiative(conn, orgId, caller.userId, parsed.data)));
    return NextResponse.json({ success: true, initiative }, { status: 201 });
  } catch (error: any) {
    return booksError(error, 'add the initiative');
  }
}
