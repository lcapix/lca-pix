// GET, POST /api/books/obligations: permits, monitoring, closure: how much,
// how often, from when, to when (or no end the data supports), and what is
// recovered, each with its source (V2 Phase 5; decision D10).

import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { parseBody } from '@/lib/ledger/requests';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError, isDate } from '@/lib/ledger/http';
import { addObligation, listObligations, ObligationBody } from '@/lib/projects/obligations';

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const obligations = await withBooks(caller.userId, caller.org.org_id, (conn) => listObligations(conn, caller.org.org_id));
    return NextResponse.json({ success: true, obligations });
  } catch (error: any) {
    return booksError(error, 'read the obligations');
  }
}

export async function POST(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(ObligationBody, json.body);
    if (!parsed.ok) return bad(parsed.error);
    if (!isDate(parsed.data.starts_on) || (parsed.data.ends_on != null && !isDate(parsed.data.ends_on))) return bad('starts_on, ends_on: dates as YYYY-MM-DD');
    const orgId = caller.org.org_id;
    const obligation = await withBooks(caller.userId, orgId, async (conn) => (await listObligations(conn, orgId, await addObligation(conn, orgId, caller.userId, parsed.data)))[0]);
    return NextResponse.json({ success: true, obligation }, { status: 201 });
  } catch (error: any) {
    return booksError(error, 'add the obligation');
  }
}
