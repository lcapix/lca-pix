// GET, POST /api/books/should-cost: should-cost sheets (V2 Phase 3g): what one
// unit should cost at market rates, each line priced as of a date from a rate
// card, BLS, an activity rate, an asset, stock, EIA or USGS, or a price with
// its named source; carbon beside it where known; set against a job's actual
// cost per unit when one is named. Kept as they came out.

import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { parseBody } from '@/lib/ledger/requests';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError, isDate } from '@/lib/ledger/http';
import { listSheets, makeSheet, SheetBody } from '@/lib/costing/should-cost-sheets';

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const sheets = await withBooks(caller.userId, caller.org.org_id, (conn) => listSheets(conn, caller.org.org_id));
    return NextResponse.json({ success: true, sheets });
  } catch (error: any) {
    return booksError(error, 'read the should-cost sheets');
  }
}

export async function POST(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(SheetBody, json.body);
    if (!parsed.ok) return bad(parsed.error);
    if (!isDate(parsed.data.as_of)) return bad('as_of: a date as YYYY-MM-DD');
    const orgId = caller.org.org_id;
    const sheet = await withBooks(caller.userId, orgId, (conn) => makeSheet(conn, orgId, caller.userId, parsed.data));
    return NextResponse.json({ success: true, sheet }, { status: 201 });
  } catch (error: any) {
    return booksError(error, 'price the should-cost sheet');
  }
}
