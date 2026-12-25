// GET, POST /api/books/opening: moving over from QuickBooks or a spreadsheet
// (V2 Phase 8, D17). POST brings in the old books at a cut-over month end:
// the trial balance a row per old account (to an account of these books
// directly, or through the plant's chart mapped in Phase 2d), open bills and
// invoices, fixed assets with their depreciation so far, and stock on hand.
// It posts one opening entry only when everything ties to the cent, before
// and after; otherwise 422 with the report and nothing written. GET: the
// opening as it came, and whether the books at the cut-over still equal it.
// POST /api/books/opening/check gives the report without posting.

import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { parseBody } from '@/lib/ledger/requests';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError } from '@/lib/ledger/http';
import { importOpening, OpeningBody, OpeningError, openingOf } from '@/lib/ledger/opening';

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const opening = await withBooks(caller.userId, caller.org.org_id, (conn) => openingOf(conn, caller.org.org_id));
    return NextResponse.json({ success: true, opening });
  } catch (error: any) {
    return booksError(error, 'read the opening');
  }
}

export async function POST(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(OpeningBody, json.body);
    if (!parsed.ok) return bad(parsed.error);
    const orgId = caller.org.org_id;
    const opening = await withBooks(caller.userId, orgId, (conn) => importOpening(conn, orgId, caller.userId, parsed.data));
    return NextResponse.json({ success: true, opening }, { status: 201 });
  } catch (error: any) {
    if (error instanceof OpeningError) return NextResponse.json({ error: error.message, report: error.report }, { status: 422 });
    return booksError(error, 'bring in the opening');
  }
}
